import type {
  CollectionAfterChangeHook,
  CollectionBeforeChangeHook,
  RequestContext,
  Where,
} from 'payload'

import { APIError } from 'payload'

import type { EventBookkeeping } from '@/lib/events/updateEventWithoutPublishing'
import { updateEventWithoutPublishing } from '@/lib/events/updateEventWithoutPublishing'
import { computeCommunityVerdict, isFeedbackOpen } from '@/lib/eventVerification/communityFeedback'
import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { activeRegistrationWhere } from '@/lib/registrations/active'
import { transition } from '@/lib/stateMachine/transition'
import { isRecord } from '@/lib/utilities/isRecord'
import { relationId } from '@/lib/utilities/relationId'
import { asSystemReq, asTrustedReq } from '@/plugins/usage/hooks'

/**
 * Registrant confirm/deny voting on unverified events, carried on the
 * registration row itself.
 *
 * ⚠ Both hooks run on every `user-submissions` write, for all four intakes, so
 * both open with a `type === 'registration'` guard.
 */

/**
 * beforeChange: gate + stamp a vote. Votes are only open while the event is
 * published and `unverified` — a denied event stops collecting votes (the
 * verdict landed), an adopted one no longer needs them (409 `feedback_closed`).
 * Re-voting while open is allowed and simply overwrites (idempotent recount).
 *
 * The vote's only writer is the CMS-hosted `/registrations/feedback` page,
 * which records it with `overrideAccess` behind a signed token and a button
 * press; #723 removed the `registrations: ['update']` grant and its access
 * branch, which were never on the path a vote takes. Both hooks serve that page.
 */
export const gateEventFeedback: CollectionBeforeChangeHook = async ({ data, originalDoc, req }) => {
  if ((data?.type ?? originalDoc?.type) !== 'registration') return data
  const incoming = data?.eventFeedback
  if (incoming === undefined || incoming === originalDoc?.eventFeedback) return data

  // An absent relationship must reach `isFeedbackOpen` as a null event, not skip
  // the gate: `event` is required, so a missing one is a refusal, not a case.
  const eventId = relationId(data?.event ?? originalDoc?.event)
  const event =
    eventId == null
      ? null
      : await req.payload
          .findByID({
            collection: 'events',
            id: eventId,
            depth: 0,
            select: { verificationStage: true, _status: true },
            overrideAccess: true,
            req: asTrustedReq(req),
          })
          .catch(() => null)

  if (!isFeedbackOpen(event)) {
    throw new APIError('Feedback is closed for this event.', 409, { code: 'feedback_closed' }, true)
  }

  return data
}

/**
 * afterChange: recount the event's confirm/deny tallies and store the verdict.
 *
 * Recount, never increment: concurrent votes converge on the true tally instead
 * of compounding a race. Writes the Wilson lower bound to the indexed
 * `confidenceScore` and the tallies into `systemMeta.communityFeedback`,
 * preserving sibling keys. When the denial threshold lands (≥5 denials AND
 * Wilson upper bound < 0.5) on a still-unverified event, the listing flips to
 * `denied` + draft — the community verdict unpublishes it.
 */
export const syncCommunityFeedback: CollectionAfterChangeHook = async ({
  data,
  doc,
  previousDoc,
  req,
}) => {
  // ⚠ The type guard is not redundant with the vote check below it. On a
  // **create** `previousDoc` is undefined, so `null === undefined` is false and a
  // row that never carried a vote passes it — here, every proposal and every
  // spawned subscribe row naming an event, at two counts and an Events write each.
  if ((data.type ?? doc.type) !== 'registration') return doc
  // `data` first: `doc` is the `afterRead` projection, which a caller-set
  // `select` narrows (#1093). Consistency with the gate above, not a reachable
  // hole — no client writes this column. The vote is read by presence rather
  // than `??`, because clearing it sends `null`.
  const feedback = 'eventFeedback' in data ? data.eventFeedback : doc.eventFeedback
  if (feedback === previousDoc?.eventFeedback) return doc
  const eventId = relationId(data.event ?? doc.event)
  if (eventId == null) return doc

  const trustedReq = asTrustedReq(req)
  /**
   * Distinct registrants, counted by Postgres: registering twice buys no second
   * vote. ⚠ **A row with no registrant is one bucket, not one vote each.** An
   * anonymous registration carries no `user` (`prepareUserSubmission` sets it
   * only from a `senderEmail`), and DISTINCT folds every such row together.
   */
  const countVotes = async (vote: 'confirmed' | 'denied') => {
    // ⚠ **No `limit` here, or the DISTINCT fold above is undone.** The adapter's
    // paginating branch counts with `COUNT(DISTINCT …)`, which drops NULL
    // entirely; only the unpaginated branch returns the NULL group as a value.
    const { totalDocs } = await req.payload.findDistinct({
      collection: 'user-submissions',
      field: 'user',
      // `activeRegistrationWhere`, not a bare `type` predicate: a row flagged
      // `spam` after its follow-up token was minted frees its seat, so it must
      // not keep a share of the power to unpublish the listing. Five denials
      // past the Wilson bound flip the event to `denied` + draft.
      where: {
        and: [
          { event: { equals: eventId } },
          activeRegistrationWhere,
          { eventFeedback: { equals: vote } },
        ],
      },
      depth: 0,
      overrideAccess: true,
      req: trustedReq,
    })
    return totalDocs
  }
  // All three are independent reads — the event's current state doesn't depend
  // on the tallies — so one round trip instead of two in an afterChange hook.
  const [confirmations, denials, event] = await Promise.all([
    countVotes('confirmed'),
    countVotes('denied'),
    req.payload.findByID({
      collection: 'events',
      id: eventId,
      depth: 0,
      select: { systemMeta: true, verificationStage: true },
      overrideAccess: true,
      req: trustedReq,
    }),
  ])
  const verdict = computeCommunityVerdict({ confirmations, denials })

  // Bookkeeping, so it must not re-validate the stored event. This hook is
  // unguarded, so a throw killed the visitor's transaction: the vote was rolled
  // back behind "Could not record your answer" (#842). The denial branch still
  // unpublishes — that is the community verdict, not editor content.
  const tally: EventBookkeeping = {
    confidenceScore: verdict.score,
    systemMeta: {
      ...(isRecord(event.systemMeta) ? event.systemMeta : {}),
      communityFeedback: { confirmations, denials, updatedAt: new Date().toISOString() },
    },
  }

  // A SYSTEM write in the caller's transaction — see `asSystemReq` for why
  // `overrideAccess` alone isn't enough (filterOptions still sees `req.user`).
  const systemReq = asSystemReq(req)
  const write = (data: EventBookkeeping, context?: RequestContext, expect?: Where) =>
    updateEventWithoutPublishing({
      payload: req.payload,
      id: eventId,
      data,
      context: { ...context, skipWriteGuard: true },
      req: systemReq,
      expect,
    })

  if (verdict.denied && event.verificationStage === 'unverified') {
    await transition({
      payload: req.payload,
      machine: EVENT_MACHINE,
      collection: 'events',
      id: eventId,
      from: 'unverified',
      to: 'denied',
      by: 'community',
      data: { ...tally, _status: 'draft' },
      // ⚠ The claim is forwarded, so a manager who adopted the class between
      // the read above and this write keeps it. Unclaimed, the write reaches
      // the stage column's guard with a stage no `community` move starts from,
      // and the refusal it throws rolls back the visitor's vote (#842).
      write: ({ data, expect, context }) => write(data as EventBookkeeping, context, expect),
    })
    return doc
  }

  await write(tally)

  return doc
}
