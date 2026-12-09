'use server'

import type { PageAction } from '../../_components/PublicPage'
import type { VerifyOutcome } from '../../_components/VerificationCard'

import { APIError, getPayload } from 'payload'

import { verifyEventFromLink } from '@/collections/Events/lifecycle/verify'
import { CONTACT_EMAIL } from '@/lib/contact'
import { serverEnv } from '@/lib/env'
import { mailtoHref } from '@/lib/utilities/mailto'
import { describeValidationErrors, validationFieldErrors } from '@/lib/utilities/validationFailure'
import { readLinkToken } from '@/plugins/login'

import config from '@payload-config'

import { redeemUrl } from '../../_components/loginUrls'

function atlasHome(): string | null {
  return serverEnv.WEMEDITATE_WEB_URL ? `${serverEnv.WEMEDITATE_WEB_URL}/map` : null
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
        message:
          'This link has expired or is no longer valid. Please use the link in your latest reminder email.',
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
    // Pre-fill a support email with everything the admin team needs to triage.
    const subject = `Event verification failed — event #${eventId}`
    const body = [
      'I tried to verify an event from a reminder email and it failed.',
      '',
      `Event ID: ${eventId}`,
      `Manager ID: ${managerId}`,
      `Time: ${occurredAt}`,
      `Error: ${detail}`,
      '',
      '(Sent from the event verification page.)',
    ].join('\n')
    const mailto = mailtoHref(CONTACT_EMAIL, subject, body)
    return {
      tone: 'error',
      title: 'Something went wrong',
      message:
        'We couldn’t save your answer. Please tell the SahajCloud team — the button below opens a pre-filled email with the details.',
      actions: [{ label: 'Report issue', href: mailto, variant: 'primary' }, ...backSecondary],
    }
  }
}
