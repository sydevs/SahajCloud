import type { DeliveryContext, DeliveryOutcome } from './types'

import { readSubmissionValue } from '@/collections/UserSubmissions/submissionData'
import type { UserMessageRow } from '@/emails/UserMessageEmail'
import { CONTACT_EMAIL } from '@/lib/contact'
import { DEFAULT_LOCALE, isValidLocale, type LocaleCode } from '@/lib/locales'
import { sendUserMessage } from '@/lib/notifications/sendUserMessage'
import { relationId } from '@/lib/utilities/relationId'

import { buildFormAnswers } from './formAnswers'
import { contextFromSubmissionData, messageSource } from './submissionContext'

/**
 * Deliver a contact submission: email it to whoever the form names.
 *
 * Throws nothing. A transport failure comes back as a retryable outcome, which
 * is what earns the task its retry and the row its `failed` status.
 */
export async function deliverContact({
  req,
  submission,
}: DeliveryContext): Promise<DeliveryOutcome> {
  const { to, answers } = await formDelivery(req, submission)
  const source = await messageSource(req, relationId(submission.client))

  try {
    await sendUserMessage({
      payload: req.payload,
      clientName: source,
      answers,
      subject: submission.subject || 'Message',
      senderEmail: submission.senderEmail ?? undefined,
      context: contextFromSubmissionData(submission.submissionData),
      receivedAt: submission.createdAt,
      to,
    })
  } catch (error) {
    // Every transport failure is retryable: the mail server being unavailable is
    // what this queue exists to survive, and nothing tells a permanent refusal apart.
    //
    // ⚠ **A throw is the only signal there is**: `payload.sendEmail` resolves to
    // `unknown`, and both adapters throw on a message not sent (`docs/rules/email.md`).
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
      retryable: true,
    }
  }

  return { ok: true, sentTo: to }
}

/**
 * Which language the recipient reads the questions in.
 *
 * Localized labels show the manager the question as the visitor was asked it. Safe
 * only because `buildPayloadLocales` sets `fallbackLocale: 'en'` (`src/lib/locales`):
 * otherwise an untranslated label arrives empty and the raw field name shows instead.
 */
function submissionLocale(submissionData: unknown): LocaleCode {
  const locale = readSubmissionValue(submissionData, 'locale')?.trim()
  // ⚠ **Gated through `isValidLocale`, not optionally.** Submitter-chosen text,
  // exempt from the URL scan, reaching the database layer as a query parameter.
  return locale != null && isValidLocale(locale) ? locale : DEFAULT_LOCALE
}

/**
 * The two things the named form decides: who reads the message, and what it asked.
 *
 * Drops `req`: a nested read joining the caller's transaction takes the whole operation
 * down with it when it goes wrong (`src/collections/AGENTS.md`). Degrades to the
 * fallbacks rather than throwing, so a manager since deleted strands no message.
 */
async function formDelivery(
  req: DeliveryContext['req'],
  submission: DeliveryContext['submission'],
): Promise<{ to: string; answers: UserMessageRow[] }> {
  // ⚠ **This one-row `Message` body covers a form deleted after the row was written**,
  // which `disableErrors` turns into `null` — nothing else: a `contact` row must name a
  // form (`UserSubmissions/fields.ts`, `needsForm`), and the other three types never
  // reach this file (`deliverers.ts`). Built here, not branched in the template.
  const messageOnly = [
    { label: 'Message', value: readSubmissionValue(submission.submissionData, 'message') ?? '' },
  ]

  const formId = relationId(submission.form)
  if (formId == null) return { to: CONTACT_EMAIL, answers: messageOnly }

  const form = await req.payload.findByID({
    collection: 'forms',
    id: formId,
    depth: 1,
    // `fields: true` pulls all nine form-builder block tables and their `_locales`
    // siblings. Narrowing is not worth it: a blocks `select` is keyed per block
    // *slug*, so the narrow form enumerates all nine, and a block type added
    // upstream would be dropped silently, losing its answers.
    select: { recipient: true, fields: true },
    locale: submissionLocale(submission.submissionData),
    overrideAccess: true,
    disableErrors: true,
  })

  if (form == null) return { to: CONTACT_EMAIL, answers: messageOnly }

  const email =
    typeof form.recipient === 'object' && form.recipient !== null ? form.recipient.email : null

  return {
    to: typeof email === 'string' && email.trim() !== '' ? email : CONTACT_EMAIL,
    answers: buildFormAnswers(form.fields, submission.submissionData),
  }
}
