import { z } from 'zod'

import { SUBMISSION_VERDICTS } from '@/collections/UserSubmissions/fields'
import { isSpamStatus } from '@/collections/UserSubmissions/statuses'
import type { UserSubmission } from '@/payload-types'

/**
 * The verdict union, read back off the generated type rather than restated —
 * `SUBMISSION_VERDICTS` is what generates it (`src/types/AGENTS.md`).
 */
export type SubmissionVerdict = NonNullable<UserSubmission['screeningResult']>['verdict']

/** The stored shape, likewise generated from the column's own `jsonSchema`. */
export type SubmissionScreeningResult = NonNullable<UserSubmission['screeningResult']>

/**
 * What an admin is told, per verdict.
 *
 * **Type-neutral on purpose**, which is the thing that made the two jobs being
 * replaced un-shareable: event-submissions' note ended "…and check this event
 * is real", meaningless for a message somebody sent us, and user-messages' was
 * written about a message. One intake means one vocabulary, so a note says what
 * the *check* found and leaves what follows to the reader — who can see the
 * row's type.
 *
 * `ok` carries none: an accepted submission needs no explanation.
 */
export const VERDICT_NOTES: Record<SubmissionVerdict, string | null> = {
  ok: null,
  blocked_sender:
    'This sender is blocked, so nothing they send is delivered. Lift the block on their Registrant record.',
  disposable_email:
    'The sender used a disposable-email domain. Treat any address here as unreachable.',
  invalid_email: 'The sender’s address is not a usable email address.',
  no_mx_records:
    'The sender’s domain publishes no mail servers, so nothing can ever be delivered to it.',
  repeat_sender:
    'This sender has been refused repeatedly in the last day. Their earlier submissions are on record.',
  duplicate_body: 'This sender has already sent this exact text inside the last day.',
  content_rejected: 'The submitted content was refused by the content checks.',
}

/**
 * Whether a stored verdict is one this build wrote. ⚠ **The column's `jsonSchema`
 * cannot answer that**: it validates on write only, so a row from before the column's
 * present shape, or from a path that skipped Payload, reads back `unknown`. Zod asserts
 * `verdict` alone — restating the rest would be a second definition, free to drift.
 */
const screeningResultGuard = z.object({ verdict: z.enum(SUBMISSION_VERDICTS) })

export function isScreeningResult(value: unknown): value is SubmissionScreeningResult {
  return screeningResultGuard.safeParse(value).success
}

/**
 * Whether this row is a spam strike against its sender.
 *
 * ⚠ **Spam statuses only, never `rejected`.** `rejected` is a manager's decline, and
 * counting it would make that judgement a strike against the person who wrote in — enough
 * of which refuse their next genuine submission. `pending` has not been screened either.
 * `confirmed_spam` is an admin agreeing with the machine, so it counts as `spam` does;
 * releasing the row back to `pending` is what withdraws the strike.
 *
 * `status` is indexed, unlike the verdict, so the `user-submissions` retention windows spell
 * these statuses in SQL rather than import this — the generated union keeps both honest.
 */
export function isSpamStrike(submission: { status?: UserSubmission['status'] | null }): boolean {
  return isSpamStatus(submission.status)
}
