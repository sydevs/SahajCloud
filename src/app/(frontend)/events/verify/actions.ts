'use server'

import type { Payload } from 'payload'

import type { PageAction } from '../../_components/PublicPage'
import type { VerifyOutcome } from '../../_components/VerificationCard'

import { APIError, getPayload } from 'payload'

import { verifyEventFromLink } from '@/collections/Events/lifecycle/verify'
import { CONTACT_EMAIL } from '@/lib/contact'
import { serverEnv } from '@/lib/env'
import { sendUserMessage } from '@/lib/notifications/sendUserMessage'
import { describeValidationErrors, validationFieldErrors } from '@/lib/utilities/validationFailure'
import { readLinkToken } from '@/plugins/login'

import config from '@payload-config'

import { redeemUrl } from '../../_components/loginUrls'

function atlasHome(): string | null {
  return serverEnv.WEMEDITATE_WEB_URL ? `${serverEnv.WEMEDITATE_WEB_URL}/map` : null
}

/** Where the message came from, as `HELP_REQUEST_SOURCE` says it for the admin. */
const VERIFY_PAGE_SOURCE = 'Event verification page'

/**
 * Mail support the triage details, and answer the address a reply reaches.
 *
 * `null` means nothing was sent — an unreadable link names nobody to reply to,
 * and a refused send must never be reported as delivered. Either way the page
 * still names the support address, which is what a reader with no mail app has
 * (#1339).
 */
async function reportVerifyFailure(args: {
  payload: Payload
  managerId: null | number | string
  eventId: number | string
  detail: string
  occurredAt: string
}): Promise<null | string> {
  const { payload, managerId, eventId, detail, occurredAt } = args
  if (managerId === null) return null
  try {
    const manager = await payload.findByID({
      collection: 'managers',
      id: managerId,
      depth: 0,
      overrideAccess: true,
      select: { name: true, email: true },
    })
    const replyTo = manager.email?.trim()
    if (!replyTo) return null
    await sendUserMessage({
      payload,
      clientName: VERIFY_PAGE_SOURCE,
      subject: `Event verification failed — event #${eventId}`,
      answers: [
        ...(manager.name?.trim() ? [{ label: 'From', value: manager.name.trim() }] : []),
        { label: 'Event ID', value: String(eventId) },
        { label: 'Manager ID', value: String(managerId) },
      ],
      senderEmail: replyTo,
      context: { error: detail },
      receivedAt: occurredAt,
    })
    return replyTo
  } catch (error) {
    payload.logger.error({
      msg: 'verify page: could not report the failure to support',
      eventId,
      managerId,
      error: error instanceof Error ? error.message : String(error),
    })
    return null
  }
}

/**
 * Server Action behind "Yes, it’s still running". Re-checks the link (never trust the
 * client), runs the shared verify op, and returns a serializable outcome. The
 * mutation lives only here, on the form's `POST` — opening the page never
 * verifies, so a mail scanner cannot.
 */
export async function verifyEventAction(
  _prev: VerifyOutcome | null,
  formData: FormData,
): Promise<VerifyOutcome> {
  const link = typeof formData.get('link') === 'string' ? (formData.get('link') as string) : ''
  const payload = await getPayload({ config })
  const home = atlasHome()
  const backSecondary: PageAction[] = home
    ? [{ label: 'Back to Sahaj Atlas', href: home, variant: 'secondary' }]
    : []
  const backPrimary: PageAction[] = home
    ? [{ label: 'Back to Sahaj Atlas', href: home, variant: 'primary' }]
    : []

  try {
    const event = await verifyEventFromLink({ payload, link })
    if (!event) {
      return {
        tone: 'warning',
        title: 'Link no longer valid',
        // The token names nobody to report as, so the address is all this
        // branch can offer — and it is still the only way out of here (#1339).
        message: `This link has expired or is no longer valid. Please use the link in your latest reminder email, or write to ${CONTACT_EMAIL}.`,
        actions: backPrimary,
      }
    }
    // The verify op re-publishes the event, so its public link resolves.
    const view: PageAction[] = event.webUrl
      ? [{ label: 'View on the map', href: event.webUrl, variant: 'primary' }]
      : []
    return {
      tone: 'success',
      title: 'Thank you',
      message: 'Your class stays on the map.',
      actions: view.length ? [...view, ...backSecondary] : backPrimary,
    }
  } catch (error) {
    const occurredAt = new Date().toISOString()
    const detail = error instanceof Error ? error.message : String(error)
    const read = await readLinkToken(link, payload.secret)
    const eventId = read.status === 'valid' ? (read.claims.verifies ?? 'unknown') : 'unknown'
    const managerId = read.status === 'valid' ? read.claims.userId : 'unknown'
    payload.logger.warn({
      msg: 'verify page: verification failed',
      eventId,
      managerId,
      error: detail,
      occurredAt,
    })

    // Invalid stored data is the one failure the manager can clear themselves,
    // so it must not land on "contact the admin team" (#842). Verifying keeps
    // refusing — the data is fixed first. The edit button spends the same page
    // link, which signs them in on the way to the event.
    const fieldErrors = validationFieldErrors(error)
    if (fieldErrors) {
      return {
        tone: 'warning',
        title: 'Fix these details first',
        message: [
          'Your class can’t stay on the map until its details are complete:',
          ...describeValidationErrors(fieldErrors),
        ].join('\n'),
        actions: [
          {
            label: 'Update the details',
            href: redeemUrl(link),
            variant: 'primary',
            method: 'post',
          },
          ...backSecondary,
        ],
      }
    }
    // A refusal the manager can act on, rather than an incident: a finished
    // class is re-listed by extending its schedule, which the edit button
    // reaches. `isPublic` is Payload's own answer to whether a message may be
    // shown, so nothing else is echoed.
    if (error instanceof APIError && error.isPublic) {
      return {
        tone: 'warning',
        title: 'Nothing to confirm',
        message: error.message,
        actions: [
          {
            label: 'Update the details',
            href: redeemUrl(link),
            variant: 'primary',
            method: 'post',
          },
          ...backSecondary,
        ],
      }
    }
    // The reader is logged out, on a page reached from an email, and may have no
    // mail app at all — so the report goes from here and the address is words
    // rather than an href (#1339).
    const replyTo = await reportVerifyFailure({
      payload,
      managerId:
        read.status === 'valid' && read.claims.collection === 'managers'
          ? read.claims.userId
          : null,
      eventId,
      detail,
      occurredAt,
    })
    return {
      tone: 'error',
      title: 'Something went wrong',
      message: replyTo
        ? `We couldn’t save your answer. We have told the SahajCloud team, who will reply to ${replyTo}. You can also write to them at ${CONTACT_EMAIL}.`
        : `We couldn’t save your answer. Please tell the SahajCloud team at ${CONTACT_EMAIL}, quoting event #${eventId}.`,
      actions: backPrimary,
    }
  }
}
