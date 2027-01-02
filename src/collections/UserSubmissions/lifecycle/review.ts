import type { PayloadRequest } from 'payload'

import { appendLogEntry } from '@/lib/atomicWrites/appendLogEntry'
import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { runQueueSoon } from '@/lib/jobs/runQueueSoon'
import { withActor } from '@/lib/stateMachine/actor'
import { relationId } from '@/lib/utilities/relationId'
import type { UserSubmission } from '@/payload-types'
import { LAND_WHERE_READ } from '@/plugins/translatableFields'

import { NO_REGION_MESSAGE, type ReviewAction } from '../machine'
import { submissionLocale } from '../submissionData'
import {
  newEventDefaults,
  type ProposedPatch,
  submissionRegionId,
  updatePatch,
} from './mergeProposal'

/**
 * Record a decision, and for an accept write the event it approves. Nothing here
 * writes `status`: the review's own update already did, which is also why
 * `submission` is the document that update wrote rather than a fresh read — an
 * edit the reviewer made in the same post is already in it.
 *
 * A spam decision is a status move, read by `INACTIVE_STATUSES`, the spam-strike
 * count and the admin's open items select; releasing a sign-up or message also
 * queues the delivery screening withheld. An accept merges an update proposal
 * field-wise, and creates a new event published and unverified.
 */
export async function applyReview(args: {
  req: PayloadRequest
  /** The row as the review's own update left it, `status` already moved. */
  submission: UserSubmission
  action: ReviewAction
  /** Who decided. */
  managerId: number | null
}): Promise<void> {
  const { req, submission, action, managerId } = args
  const payload = req.payload
  const now = new Date()

  /**
   * Record the decision on the row's own log — `user-submissions` has one.
   *
   * Still a second write, rather than something the review's own update could
   * have carried: on a new-event accept it stamps the `event` relationship, and
   * that id does not exist until the create below has run.
   */
  const decide = async (activity: string, extra?: Record<string, unknown>) => {
    if (extra) {
      await payload.update({
        collection: 'user-submissions',
        id: submission.id,
        data: extra,
        // Nothing reads the result, and `depth: 0` is what stops Payload paying
        // for it: at the config's default depth this row's afterRead populates
        // six relationships and recomputes both virtual review projections — a
        // second `mergeProposal` and a second whole-Events diff per decision.
        depth: 0,
        overrideAccess: true,
        // This write forwards the reviewing manager's `req`, so the review hook
        // sees it too — and a recursion here would create an event per turn.
        // ⚠ It names the row: the flag lands on the caller's own request, so a
        // bare `true` silenced every later row of a bulk accept.
        context: { skipSubmissionReview: submission.id, skipWriteGuard: true },
        req,
      })
    }
    await appendLogEntry({
      payload,
      collection: 'user-submissions',
      id: submission.id,
      entry: { at: now.toISOString(), type: 'review', managerId, cells: { activity } },
      req,
    })
  }

  if (action === 'confirm-spam') {
    await decide('Confirmed as spam')
    return
  }

  if (action === 'reopen' && submission.type === 'proposal') {
    // A screening false positive, or a rejection a manager wants back.
    await decide('Reopened for review')
    return
  }

  if (action === 'reopen' || action === 'resend') {
    // ⚠ A released sign-up or message was never delivered: screening queues
    // delivery only on a pass, so releasing it must queue what that pass would
    // have. A resend is the same act for the other reason — the send itself
    // failed — and both leave the row `pending` for the delivery job to settle.
    await decide(action === 'resend' ? 'Queued for delivery again' : 'Released as not spam')
    await payload.jobs.queue({
      task: 'deliverSubmission',
      input: { submissionId: submission.id },
      queue: 'screening',
      req,
    })
    runQueueSoon({
      payload,
      queue: 'screening',
      label: 'applyReview',
      context: { submissionId: submission.id },
      afterCommit: true,
    })
    return
  }

  if (action === 'reject') {
    await decide('Rejected')
    return
  }

  const targetEventId = relationId(submission.event)
  const patch = (submission.proposed ?? {}) as ProposedPatch
  // The sender's language, not the reviewer's admin locale: a proposed title is
  // the copy a reader in that language sees.
  const locale = submissionLocale(submission.submissionData)

  if (targetEventId != null) {
    // Update proposal: apply the patch as a normal save (verifyOnSave runs).
    // An accepted correction is editor content, so it must validate, and it lands
    // on the text its sender read — the draft included.
    // eslint-disable-next-line no-restricted-syntax -- validates on purpose (#1390)
    await payload.update({
      collection: 'events',
      id: targetEventId,
      data: updatePatch(patch),
      locale,
      // Nothing reads the result. Without this, Events' afterRead runs the whole
      // listing-quality registry plus `webUrl` and `upcomingDates` for it.
      depth: 0,
      overrideAccess: true,
      // A correction is to the text the sender saw, which may be the original.
      context: { skipWriteGuard: true, [LAND_WHERE_READ]: true },
      req,
    })
    await decide(`Accepted — changes applied to event #${targetEventId}`)
    return
  }

  const regionId = submissionRegionId(submission)
  // The accept move's own condition refuses a write without one, so this
  // narrows rather than refusing a second time.
  if (regionId == null) throw new Error(NO_REGION_MESSAGE)

  // Optional, and only meaningful here: assigning one adopts the listing on
  // creation instead of leaving it on the map as unverified.
  const assignedManagerId = relationId(submission.manager)

  const created = await payload.create({
    collection: 'events',
    data: {
      // `newEventDefaults` is the whole contract — the derived `inactive` (no
      // schedule proposed, so a dormant listing, whose contact info the Events
      // validation then requires) and `_status` included. The preview and the
      // diff compose from the same function, so approving is what gets written.
      ...newEventDefaults(patch, assignedManagerId),
      ...patch,
      region: regionId,
      // The submitter is `system.user` here — the same `upsertUserByEmail`
      // result `event-submissions` stored under its own `submitter` column.
      submitter: relationId(submission.user),
    } as never,
    locale,
    // Only `id` is read below; see the update above for what the decoration costs.
    depth: 0,
    overrideAccess: true,
    // `skipVerifyHook` means "don't open a verification cycle" — right for an
    // unadopted listing, wrong for an adopted one: with a manager this save must
    // take the same path as assigning one in the admin, or the event is stamped
    // `verified` with no `nextCheckAt` and never comes up again.
    context: withActor(
      { skipVerifyHook: assignedManagerId == null, skipWriteGuard: true },
      EVENT_MACHINE,
      'proposal',
    ),
    req,
  })

  await decide(`Accepted — event #${created.id as number} created`, { event: created.id })
}
