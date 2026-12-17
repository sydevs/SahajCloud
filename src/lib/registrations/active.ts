import type { Where } from 'payload'

import { SUBMISSION_STATUSES } from '@/collections/UserSubmissions/statuses'
import type { UserSubmission } from '@/payload-types'

/**
 * Whether a registration row still counts — for a reminder, a follow-up, or fullness.
 *
 * A registration refused by screening is **flagged, not deleted**: no job recalls an email
 * already sent, and a manager needs the evidence to unwind a false positive. What `spam`
 * buys is this exclusion — no reminders, no seat held. `confirmed_spam` and `rejected` too.
 *
 * `failed` is excluded for a different reason: its own delivery never happened, so the
 * person has never been told they are registered, and a reminder is worse than silence.
 *
 * ⚠ **Its consumers arrive in Phase 3.** `SendSessionReminders`, `SendPostEventFollowUps`
 * and the fullness count query the `registrations` collection this replaces until it goes.
 */
export function isActiveRegistration(submission: {
  type?: UserSubmission['type'] | null
  status?: UserSubmission['status'] | null
}): boolean {
  return (
    submission.type === 'registration' &&
    submission.status != null &&
    !INACTIVE_STATUSES.includes(submission.status)
  )
}

/**
 * The two statuses a seat is still held on: confirmed, and not yet settled.
 *
 * ⚠ **Stated as the small set, the other four derived from it** — otherwise a status
 * added later counts as an active seat, against the event's limit and in the reminder
 * queue, the failure nobody notices. `tests/unit/registration-active.spec.ts` pins the pair.
 */
const ACTIVE_STATUSES: readonly UserSubmission['status'][] = ['accepted', 'pending']

const INACTIVE_STATUSES: readonly UserSubmission['status'][] = SUBMISSION_STATUSES.filter(
  (status) => !ACTIVE_STATUSES.includes(status),
)

/**
 * The same rule as SQL, for a query that must select on it.
 *
 * One rule, two expressions — kept in one file so they cannot drift, and pinned
 * against each other by `tests/unit/registration-active.spec.ts`. `status` is
 * indexed, so this stays a cheap predicate.
 */
export const activeRegistrationWhere: Where = {
  type: { equals: 'registration' },
  status: { not_in: [...INACTIVE_STATUSES] },
}
