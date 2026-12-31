import type { Payload, PayloadRequest, TaskConfig, Where } from 'payload'

import { createElement } from 'react'

import { readSubmissionValue, submissionLocale } from '@/collections/UserSubmissions/submissionData'
import type { FollowUpSection } from '@/emails/PostEventFollowUpEmail'
import { PostEventFollowUpEmail } from '@/emails/PostEventFollowUpEmail'
import { appendLogEntry } from '@/lib/atomicWrites/appendLogEntry'
import { isFeedbackOpen } from '@/lib/eventVerification/communityFeedback'
import { runClock } from '@/lib/jobs/runClock'
import type { LocaleCode } from '@/lib/locales'
import { activeRegistrationWhere } from '@/lib/registrations/active'
import { buildFeedbackEmailLink, signFeedbackToken } from '@/lib/registrations/feedbackLinks'
import { resolveEmailStrings } from '@/lib/translations/emailStrings'
import { createTranslator } from '@/lib/translations/translator'
import { headerDisplayName, stripNewlines } from '@/lib/utilities/emailSafeText'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import type { Event, UserSubmission } from '@/payload-types'
import { getSeekerEmailBrand, renderEmail, USER_EMAIL_FROM } from '@/plugins/email'

const PAGINATION_LIMIT = 200

/**
 * How far back the sweep looks for un-followed-up registrations. Bounds the
 * scan (rows outside the window are never revisited) and keeps the ask timely:
 * a "did it take place?" three months late is noise.
 */
/** `type` slug for follow-up entries in the registration's `activityLog`. */
const FOLLOW_UP_LOG_EVENT = 'post-event-follow-up'

const FOLLOW_UP_WINDOW_DAYS = 30

interface FollowUpResult {
  scanned: number
  sent: number
  failed: number
}

/** The registration's registered-for moment has passed and no follow-up went out. */
function dueWhere(now: Date): Where {
  const windowStart = new Date(now.getTime() - FOLLOW_UP_WINDOW_DAYS * 24 * 60 * 60 * 1000)
  return {
    and: [
      // ⚠ **`activeRegistrationWhere` is load-bearing here, not an optimisation.** Nothing
      // else in this `where` is a type filter: `startingAt` is registration-shaped by an admin
      // `condition`, never by the column. Without it this sweep would find contact, subscribe
      // and proposal rows with a past `startingAt` and mail their senders a feedback ask.
      activeRegistrationWhere,
      { startingAt: { less_than: now.toISOString() } },
      { startingAt: { greater_than: windowStart.toISOString() } },
      { followUpSentAt: { exists: false } },
      { eventFeedback: { exists: false } },
    ],
  }
}

async function sendFollowUp(
  payload: Payload,
  req: PayloadRequest,
  registration: UserSubmission,
  now: Date,
): Promise<boolean> {
  const event = registration.event as Event | number

  // The address is the row's own column and the name a submission pair — the
  // authoritative copy, not the `users` value derived from it.
  // `senderEmail` is deliberately optional (an anonymous submission is
  // allowed), so an absent one is a skip, never a mail to nobody.
  const registrantEmail = registration.senderEmail?.trim()
  const registrantName = readSubmissionValue(registration.submissionData, 'name')

  // Depth-1 load below populates the event; a bare id means the relation is broken.
  if (typeof event !== 'object' || !registrantEmail) return false

  // Today's only follow-up content is the feedback ask, which applies solely
  // to unverified, still-published events. Anything else has no sections →
  // nothing to send; leave the ledger unstamped so future follow-up types can
  // still reach these registrations.
  const sections: FollowUpSection[] = []
  if (isFeedbackOpen(event)) {
    const token = await signFeedbackToken({ submissionId: registration.id }, payload.secret, now)
    sections.push({
      type: 'feedback-ask',
      confirmUrl: buildFeedbackEmailLink(token, 'confirmed'),
      denyUrl: buildFeedbackEmailLink(token, 'denied'),
    })
  }
  if (sections.length === 0) return false

  // Registrant mail: the client service's brand, the registrant's own locale,
  // replies routed to the service. Same shape as the confirmation and reminder
  // — see the checklist in `docs/rules/email.md`.
  const client = typeof registration.client === 'object' ? registration.client : null
  const brand = getSeekerEmailBrand(client)
  const strings = await resolveEmailStrings({
    payload,
    // `locale` is a submission pair now, not a column — `deliverRegistration`
    // reads it the same way. Do not add a column for it.
    locale: submissionLocale(registration.submissionData),
    req,
  })

  const t = createTranslator(strings)
  const templateProps = {
    brand,
    strings,
    registrantName: registrantName || 'there',
    eventTitle: typeof event.title === 'string' ? event.title : 'your class',
    sections,
  }

  await payload.sendEmail({
    to: registrantEmail,
    // Resend verifies senders per domain, so we can't send as the client; the
    // display name carries the branding.
    from: `${headerDisplayName(brand.productName)} <${USER_EMAIL_FROM}>`,
    ...(client?.supportEmail && { replyTo: client.supportEmail }),
    // The event title is manager-authored free text; strip line breaks so it
    // can't inject a second header off the Subject line.
    subject: stripNewlines(t('followup_subject', { event: templateProps.eventTitle })),
    ...(await renderEmail(createElement(PostEventFollowUpEmail, templateProps))),
  })

  // The watermark the sweep filters on, and the manager-readable record of the
  // same send. A JSON column can't be `where`d cheaply, so both — and the log
  // half is appended in the database, so a writer working on the same row at
  // the same time keeps its own entries.
  await payload.update({
    collection: 'user-submissions',
    id: registration.id,
    data: { followUpSentAt: now.toISOString() },
    overrideAccess: true,
    context: { skipWriteGuard: true },
    req,
  })
  await appendLogEntry({
    payload,
    collection: 'user-submissions',
    id: registration.id,
    entry: {
      at: now.toISOString(),
      type: FOLLOW_UP_LOG_EVENT,
      key: String(registration.id),
      cells: {
        activity: `Post-event follow-up for “${templateProps.eventTitle}”`,
        sentTo: { label: 'email', text: registrantEmail },
      },
    },
    req,
  })
  return true
}

/**
 * Post-event follow-up sweep: emails each registrant whose registered-for occurrence has
 * passed (within the 30-day window) exactly once — the `followUpSentAt` stamp is the ledger,
 * and this sweep writes it only after a successful send, so a failed transport retries next
 * run. It is not the only writer: the Atlas import stamps a registration whose session already
 * started (`importedFollowUpSentAt`), so a legacy class is never asked about. Today's content
 * is the confirm/deny ask for unverified listings; the email's `sections` are the extension
 * point for future follow-ups.
 */
export const SendPostEventFollowUps: TaskConfig<'sendPostEventFollowUps'> = {
  slug: 'sendPostEventFollowUps',
  label: 'Send Post-Event Follow-Ups',
  retries: 1,
  concurrency: {
    key: () => 'sendPostEventFollowUps',
    exclusive: true,
  },
  outputSchema: [
    { name: 'scanned', type: 'number', required: true },
    { name: 'sent', type: 'number', required: true },
    { name: 'failed', type: 'number', required: true },
  ],
  schedule: [
    {
      cron: '0 3 * * *', // daily at 03:00 UTC (after the ExpireEvents sweep)
      queue: 'nightly',
    },
  ],
  handler: async ({ req }) => {
    const payload = req.payload
    const now = runClock(req)
    const result: FollowUpResult = { scanned: 0, sent: 0, failed: 0 }

    let page = 1
    let hasNextPage = true
    const due: { id: number; locale: LocaleCode }[] = []
    while (hasNextPage) {
      const batch = await payload.find({
        collection: 'user-submissions',
        where: dueWhere(now),
        depth: 0,
        limit: PAGINATION_LIMIT,
        page,
        overrideAccess: true,
        req,
      })
      due.push(
        ...batch.docs.map((doc) => ({
          id: doc.id,
          locale: submissionLocale(doc.submissionData),
        })),
      )
      hasNextPage = batch.hasNextPage
      page++
    }

    for (const { id, locale } of due) {
      result.scanned++
      try {
        const registration = (await payload.findByID({
          collection: 'user-submissions',
          id,
          // Depth 1 populates the class at this read's own locale, so the follow-up names
          // it as the registrant reads it. `user-submissions` has no localized field of its
          // own, so nothing else about the row changes with the language.
          locale,
          depth: 1,
          overrideAccess: true,
          // Not this run's own locale, and `createLocalReq` assigns onto the request it is
          // given, so a copy — the ledger writes below run on `req` after this.
          req: localeIsolatedReq(req),
        })) as UserSubmission
        if (await sendFollowUp(payload, req, registration, now)) result.sent++
      } catch (error) {
        result.failed++
        req.payload.logger.warn({
          msg: 'SendPostEventFollowUps: per-registration failure — continuing',
          submissionId: id,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }

    req.payload.logger.info({ msg: 'SendPostEventFollowUps complete', ...result })
    return { output: result }
  },
}
