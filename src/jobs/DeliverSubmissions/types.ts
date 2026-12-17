import type { PayloadRequest } from 'payload'

import type { UserSubmission } from '@/payload-types'

/**
 * What one delivery attempt produced.
 *
 * `retryable` is why this is a union rather than a thrown error: a refused credential and
 * a timed-out SMTP connection are both "it did not arrive", but only one differs next time.
 *
 * ⚠ **This is not a second email system.** Every email goes out through `payload.sendEmail`,
 * rendered by `@/plugins/email`; this union is the layer above the transport. A `subscribe`
 * row is no email at all (`@/lib/mailingList/subscribe.ts`), `sendEmail` reports nothing but
 * a throw (`docs/rules/email.md`), mail has no retry policy but the queue's
 * (`TaskConfig.retries`), and `sentTo`/`detail` become an `activityLog` entry per attempt.
 */
export type DeliveryOutcome =
  | {
      ok: true
      /** Where it went, as one line for the activity log. */
      sentTo: string
      /** What the receiving end called the result, when it named one. */
      detail?: string
    }
  | { ok: false; detail: string; retryable: boolean }

/** What every per-type delivery is handed. */
export interface DeliveryContext {
  req: PayloadRequest
  submission: UserSubmission
}

/**
 * One submission type's delivery, and the only shape the job knows about.
 *
 * Two rules let the task treat all four identically: **it throws nothing**, and it decides
 * whether a failure is worth another attempt. A throw would skip the `activityLog` entry
 * and the `failed` status, and spend all three retries on a refusal that cannot change.
 */
type SubmissionDeliverer = (context: DeliveryContext) => Promise<DeliveryOutcome>

/**
 * One submission type's delivery, and what delivering it means for the row.
 *
 * ⚠ **`deliveredStatus` is a fact about the type, not an attempt.** A **proposal** stays
 * `pending`: its delivery only asks a manager to review. Settling it hid the review buttons
 * and, since #909 put the accept on that transition, would create the event nobody approved.
 */
interface SubmissionDelivery {
  deliver: SubmissionDeliverer
  deliveredStatus: UserSubmission['status']
}

/**
 * The delivery table: one entry per submission type, and the one place a new type is
 * wired in.
 *
 * **The key type is read back off the generated `UserSubmission['type']` union rather than
 * restated**, which is the point of the alias. `SUBMISSION_TYPES`
 * (`@/collections/UserSubmissions/fields.ts`) generates that column, so adding an option
 * there and regenerating types makes a `DeliveryRegistry` missing its entry a **compile
 * error**. Same shape, for the same reason, as `TYPE_LABELS` and `TYPE_SUBMISSION_KEYS`.
 */
export type DeliveryRegistry = Record<UserSubmission['type'], SubmissionDelivery>
