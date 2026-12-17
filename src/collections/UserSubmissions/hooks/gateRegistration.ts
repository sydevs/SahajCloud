import type { CollectionBeforeValidateHook } from 'payload'

import { APIError } from 'payload'

import { isActiveRegistration } from '@/lib/registrations/active'
import { countActiveRegistrations } from '@/lib/registrations/fullness'
import { evaluateRegistrationGate } from '@/lib/registrations/gating'
import { relationId } from '@/lib/utilities/relationId'
import { asTrustedReq } from '@/plugins/usage/hooks'

import { findRepeatRegistration, senderByEmail } from './mergeRepeatRegistration'

/**
 * Refuse a registration the event is not open to, with the machine-readable
 * code the Atlas widget maps to its UI.
 *
 * ⚠ **`beforeValidate`, not `beforeChange`.** Payload runs every
 * `beforeValidate` ahead of every `beforeChange`, and `prepareUserSubmission`
 * is a `beforeValidate`, so only a `beforeValidate` listed before it can run
 * first. That buys cost, not correctness: `upsertUserByEmail` rides the
 * caller's `req`, so a later throw rolls its `users` row back either way, and
 * going first saves that write plus a `forms` read on a refused registration.
 */
export const gateRegistration: CollectionBeforeValidateHook = async ({ data, operation, req }) => {
  if (operation !== 'create' || data?.type !== 'registration') return data
  // ⚠ **Client-originated creates only.** A manager recording a registration by
  // hand on a full event is a deliberate act, and `prepareUserSubmission` splits
  // on this same condition for its URL scan. It is also the importer's exemption:
  // a Local API import of historical rows (#799) carries no client user.
  if (req.user?.collection !== 'clients') return data

  // Not `required` on a registration row, deliberately — a registration may be
  // recorded before its occurrence is resolved. No event, nothing to gate.
  const eventId = relationId(data?.event)
  if (eventId == null) return data

  // `overrideAccess: false` keeps 404 and 409 distinct: an event the caller may
  // not see is *absent*, while an ended one is found and refused `event_ended`.
  // `asTrustedReq` exempts the read from the client `select` requirement and
  // from `excludeFinishedEvents`.
  const { docs } = await req.payload.find({
    collection: 'events',
    where: { id: { equals: eventId } },
    limit: 1,
    depth: 0,
    overrideAccess: false,
    req: asTrustedReq(req),
  })

  if (docs.length === 0) {
    throw new APIError(
      'Event not found or not open for registration.',
      404,
      { code: 'event_not_found' },
      true,
    )
  }

  // ⚠ No `select` here on purpose. `evaluateRegistrationGate` reads
  // `registrationMode`, `registrationLimit`, `schedule` (through `shouldFinish`)
  // and `inactive`; a narrower projection silently changes the verdict rather
  // than failing.
  const event = docs[0]

  // The count→create window is not transactional, so a burst can overshoot the
  // limit by a few — an acceptable soft cap for a meditation class.
  const { totalDocs: registrationCount } = await countActiveRegistrations({
    payload: req.payload,
    eventId,
    req,
  })

  let rejection = evaluateRegistrationGate({
    event,
    registrationCount,
    now: new Date(),
    startingAt: data.startingAt,
  })

  // Updating a seat already held (`mergeRepeatRegistration`) takes no new one.
  // `event_full` is the gate's last check, so nothing else is waived; and only
  // then is the extra read paid.
  if (rejection?.code === 'event_full' && typeof data.senderEmail === 'string') {
    const existing = await findRepeatRegistration(
      asTrustedReq(req),
      eventId,
      senderByEmail(data.senderEmail),
    )
    if (existing && isActiveRegistration(existing)) rejection = null
  }
  if (rejection) {
    // `APIError`'s fourth argument is what puts `code` at `errors[].data.code`,
    // which is the envelope sydevs/SahajAtlasWeb#171 reads.
    throw new APIError(rejection.message, rejection.status, { code: rejection.code }, true)
  }

  // ⚠ **A registration with no session is one nobody can follow up.**
  // `SendPostEventFollowUps` selects on `startingAt`, so a row without one stays
  // invisible to it. The widget has always sent the visitor's chosen session
  // (sydevs/SahajAtlasWeb `src/types/registration.ts`), so this narrows no contract (#1120).

  // ⚠ **Last, after every refusal that names a code.** An unknown, ended or full
  // event is the more useful answer, and a row naming no event at all returned
  // above. No `code` of its own: the error-code union is a file three repos sync,
  // and a widget that cannot produce this refusal has nothing to map.
  if (data.startingAt == null || data.startingAt === '') {
    throw new APIError('A registration must say which session it is for.', 400, undefined, true)
  }

  return data
}
