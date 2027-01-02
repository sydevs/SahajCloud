import type { EmailAdapter, SendEmailOptions } from 'payload'
import type { ErrorResponse } from 'resend'

import { resendAdapter as payloadResendAdapter } from '@payloadcms/email-resend'

import { serverEnv } from '@/lib/env'
import { headerDisplayName } from '@/lib/utilities/emailSafeText'
import { capture } from '@/plugins/sentry/capture'

import { getEmailBrand } from './brand'
import { MANAGER_EMAIL_FROM } from './senders'

/**
 * Flatten nodemailer's `Address | string` forms to the strings Resend takes.
 *
 * Payload's adapter keeps only an `Address`'s `address`, dropping a region manager's name
 * from Reply-To, so `headerDisplayName` writes it into the string here and quotes a name
 * holding a comma. An entry with no `address` (nodemailer 10 made it optional) is warned on.
 */
function toAddressList(
  value: SendEmailOptions['replyTo'],
  onUnsupported: (name: string) => void,
): string[] | undefined {
  const addresses: string[] = []

  const take = (entry: SendEmailOptions['replyTo']): void => {
    if (Array.isArray(entry)) {
      entry.forEach(take)
      return
    }
    if (typeof entry === 'string') {
      addresses.push(entry)
      return
    }
    if (!entry) return

    const { address, name } = entry
    if (!address) {
      onUnsupported(name ?? 'unnamed')
      return
    }
    addresses.push(name ? `${headerDisplayName(name)} <${address}>` : address)
  }

  take(value)

  return addresses.length > 0 ? addresses : undefined
}

/**
 * Resend's own names for a spent allowance.
 *
 * ⚠ **Typed against the SDK's error union**, so a rename there fails `tsc` here instead of
 * leaving the two jobs' break quietly dead.
 */
const QUOTA_ERRORS = [
  'daily_quota_exceeded',
  'monthly_quota_exceeded',
] as const satisfies readonly ErrorResponse['name'][]

/**
 * Whether Resend refused a send because the account's daily or monthly quota is spent, so
 * every later send will be refused too. Payload's adapter keeps only Resend's error name,
 * inside the message.
 */
export const isQuotaError = (error: unknown): boolean =>
  error instanceof Error && QUOTA_ERRORS.some((name) => error.message.includes(name))

/**
 * Production mail: Payload's own Resend adapter (`@payloadcms/email-resend`), wrapped for
 * the two things it leaves to us — Reply-To display names, and a failed send reaching Sentry.
 *
 * ⚠ **A failure is captured here, then thrown.** Most callers catch the throw to answer
 * "not sent" — the sign-in routes must answer uniformly whatever happened — so nothing
 * would otherwise reach the Sentry plugin, and a delivery failure would exist only as a
 * pino line (#320). No part of the message goes with it: a `user-messages` send carries a
 * viewer-authored subject, and that collection sits in no project: it holds personal data.
 */
export const resendAdapter = (): EmailAdapter => {
  return (args) => {
    const { payload } = args
    const apiKey = serverEnv.RESEND_API_KEY

    if (!apiKey) {
      payload.logger.warn({ msg: 'Resend API key not configured - email will not be sent' })
    }

    const adapter = payloadResendAdapter({
      apiKey: apiKey ?? '',
      // Payload composes these into a `From` for its own auth mail and for a
      // send naming none. Both audiences are managers, hence the manager
      // sender, named from the brand `Managers.ts` builds the subject from.
      defaultFromAddress: MANAGER_EMAIL_FROM,
      defaultFromName: getEmailBrand().productName,
    })(args)

    return {
      ...adapter,
      async sendEmail(message) {
        try {
          if (!apiKey) throw new Error('Email not sent: Resend API key not configured')
          const replyTo = toAddressList(message.replyTo, (name) =>
            payload.logger.warn({ msg: 'Resend: dropping replyTo entry with no address', name }),
          )
          const sent = await adapter.sendEmail({ ...message, replyTo })
          payload.logger.info({
            msg: 'Email sent successfully',
            messageId: (sent as { id?: string }).id,
          })
          return sent
        } catch (error) {
          capture({ error, message: 'Email not sent', logger: payload.logger })
          throw error
        }
      },
    }
  }
}
