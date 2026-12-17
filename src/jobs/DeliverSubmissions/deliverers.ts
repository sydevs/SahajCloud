import type { DeliveryRegistry } from './types'

import { deliverContact } from './deliverContact'
import { deliverProposal } from './deliverProposal'
import { deliverRegistration } from './deliverRegistration'
import { deliverSubscribe } from './deliverSubscribe'

/**
 * Every per-type difference in delivery, in one table.
 *
 * **To add a submission type, add a row here and nothing else in this job.** The retry
 * bound, the `activityLog` entry, the `failed` status and the settled guard apply to
 * whatever is added; each row also says what a success leaves the row's `status` at.
 *
 * ⚠ **Omitting a row is a compile error, not a runtime `undefined`.** `DeliveryRegistry`
 * keys on the generated `UserSubmission['type']` union, so a regenerated type cannot ship
 * without a deliverer, unlike a `switch` whose `default` absorbs it. The gap before
 * `pnpm generate:types` catches up is closed by `tests/unit/submission-deliverers.spec.ts`.
 */
export const DELIVERERS: DeliveryRegistry = {
  contact: { deliver: deliverContact, deliveredStatus: 'accepted' },
  subscribe: { deliver: deliverSubscribe, deliveredStatus: 'accepted' },
  registration: { deliver: deliverRegistration, deliveredStatus: 'accepted' },
  // The one row that is not settled by its own delivery — see `SubmissionDelivery`.
  proposal: { deliver: deliverProposal, deliveredStatus: 'pending' },
}
