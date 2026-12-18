import type { PillStyle } from '@/fields/pillCell'
import type { UserSubmission } from '@/payload-types'

/**
 * The status vocabulary, in a leaf module.
 *
 * The admin review components need it, and `fields.ts` pulls in `zod`, `@/fields` and
 * every review hook — importing it from a `'use client'` component would ship all of
 * that to the browser (`src/AGENTS.md`, the barrel hazard). Only a type is imported here.
 */

/**
 * One six-state vocabulary for every type.
 *
 * `pending` covers both "screening is still running" and "screening passed, a human
 * has not looked" — told apart by whether `screeningResult` exists.
 *
 * ⚠ `spam` is the machine's refusal and `rejected` a manager's decline, kept apart so
 * nothing re-derives who refused a row: abuse counting selects `spam`, and a decline is
 * never a strike against the person who wrote in. `confirmed_spam` is an admin agreeing,
 * and is a status rather than a flag because the open-items list selects `spam` alone.
 *
 * `failed` means the decision went fine and the delivery did not, so it is not terminal.
 */
export const SUBMISSION_STATUSES = [
  'pending',
  'accepted',
  'rejected',
  'spam',
  'confirmed_spam',
  'failed',
] as const

/**
 * What each status is called, in the list column, the `status` select and the
 * review banner alike. One definition, so a row and the document it opens never
 * disagree.
 */
export const STATUS_LABELS: Record<UserSubmission['status'], string> = {
  pending: 'Pending',
  accepted: 'Accepted',
  rejected: 'Rejected',
  spam: 'Spam',
  confirmed_spam: 'Confirmed spam',
  failed: 'Failed',
}

/** Coloured by whether anyone must act. The Registrations view, for managers, colours by its filters. */
export const STATUS_PILLS: Record<UserSubmission['status'], PillStyle> = {
  pending: 'warning',
  accepted: 'success',
  rejected: 'light-gray',
  spam: 'light-gray',
  confirmed_spam: 'light-gray',
  failed: 'error',
}

/**
 * Still actionable — Accept / Reject are offered.
 *
 * ⚠ `failed` belongs here. It means the decision path was fine and the review
 * email did not send, so a manager who reaches the row by another route must
 * still be able to act on it. `event-submissions`' own open set had no such
 * status, and porting it verbatim would have refused them.
 */
export const OPEN_REVIEW_STATUSES: readonly UserSubmission['status'][] = ['pending', 'failed']

/**
 * Refused as spam — the machine's call, and an admin agreeing with it.
 *
 * `as const` on purpose: the two members are offered different decisions, so
 * the button map keys on this union and a third member is a compile error
 * rather than a status nobody can settle.
 */
export const SPAM_REVIEW_STATUSES = [
  'spam',
  'confirmed_spam',
] as const satisfies readonly UserSubmission['status'][]

export type SpamReviewStatus = (typeof SPAM_REVIEW_STATUSES)[number]

export const isSpamStatus = (status: null | string | undefined): status is SpamReviewStatus =>
  (SPAM_REVIEW_STATUSES as readonly (null | string | undefined)[]).includes(status)

/**
 * Shelved without touching an event, so returning one to `pending` is safe.
 * Deliberately not `accepted`: that already wrote to an event, and reopening it
 * would invite a second Accept that created a duplicate listing or re-applied a
 * patch a manager has since edited away.
 */
export const REOPENABLE_REVIEW_STATUSES: readonly UserSubmission['status'][] = ['rejected', 'spam']

/**
 * What each screening verdict is called where a reader meets it — the status
 * banner's "Refused by screening: …". The complete sentence is screening's own
 * note; this is the short form beside the heading.
 */
export const VERDICT_LABELS: Record<
  NonNullable<UserSubmission['screeningResult']>['verdict'],
  string
> = {
  ok: 'passed',
  blocked_sender: 'blocked sender',
  disposable_email: 'disposable email address',
  invalid_email: 'invalid email address',
  no_mx_records: 'email domain accepts no mail',
  repeat_sender: 'repeatedly refused sender',
  duplicate_body: 'duplicate message',
  content_rejected: 'content refused',
}
