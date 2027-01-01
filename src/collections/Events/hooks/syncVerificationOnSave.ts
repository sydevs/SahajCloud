import type { CollectionBeforeChangeHook } from 'payload'

import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { isPreAdoptionStage, type VerificationStage } from '@/lib/eventVerification/stages'
import {
  remindersSilenced,
  resolveNextCheckAt,
  retentionFrom,
} from '@/lib/eventVerification/watermark'
import { lastOccurrenceEnd } from '@/lib/schedule/scheduleHooks'
import { declareActor } from '@/lib/stateMachine/actor'
import { relationId } from '@/lib/utilities/relationId'
import type { EventSchedule } from '@/types/schedule'

import { actorFromUser, computeVerifyFields, managerCadence } from '../lifecycle/verify'

/**
 * Maintain an event's verification fields on every save, in two mutually exclusive
 * branches split by whether the event has a manager.
 *
 * **Pre-adoption** (`unverified` / `denied`, no manager): nothing is verified; the save
 * re-derives the `nextCheckAt` watermark alone, which is what lets the nightly job find
 * the event when its schedule runs out. Editing an unverified listing's text is not
 * vouching that it exists, so the stage is left alone.
 *
 * **Managed**: any meaningful edit re-opens the cycle, and `_status` follows the manager's
 * own save choice. Adoption and a restore are the exceptions (#1120, #1116).
 */
export const syncVerificationOnSave: CollectionBeforeChangeHook = async ({
  data,
  req,
  originalDoc,
  context,
}) => {
  const schedule = mergedSchedule(data, originalDoc)
  const inactive = (data.inactive ?? originalDoc?.inactive) as boolean | null | undefined

  // `data.manager` is the incoming relationship id; fall back to the persisted
  // value when the manager isn't part of this change.
  const managerId = relationId(data.manager ?? originalDoc?.manager)
  const stage = (data.verificationStage ?? originalDoc?.verificationStage) as string | undefined
  const status = (data._status ?? originalDoc?._status) as string | null | undefined

  // Pre-adoption branch — derived data only, so it ignores `skipVerifyHook`, which means
  // "don't re-open the verification cycle", a decision only the managed branch makes. Both
  // paths that create an unverified event set the flag, so honouring it here would leave
  // those events with no watermark, and they would never finish. Hence it runs first.
  if (!managerId && isPreAdoptionStage(stage)) {
    return { ...data, nextCheckAt: resolveNextCheckAt({ stage: 'unverified', schedule, inactive }) }
  }

  // The preview fixture states each event's stage and watermark itself.
  if (context?.skipVerifyHook || context?.fixture) return data

  // A restore clears `deletedAt` and leaves the stage and the past watermark
  // that had the event trashed, so the nightly run trashes it again the same
  // night. Both branches below re-arm from the restore instead (#1116).
  const restored = 'deletedAt' in data && data.deletedAt == null && originalDoc?.deletedAt != null

  if (originalDoc?.verificationStage === 'finished' && !revivesFinishedEvent(schedule)) {
    return restored ? { ...data, nextCheckAt: retentionFrom(new Date()) } : data
  }
  // A managerless event on a managed stage (e.g. `finished` after never being
  // adopted) has no cadence to verify against — leave it be, unless this save
  // revived or restored it: then it awaits adoption again, or its stage's own
  // deadline would trash a live listing.
  if (!managerId) {
    if (originalDoc?.verificationStage !== 'finished' && !restored) {
      // Hidden, it gets no reminders. Nothing re-arms it here: to publish it again needs a
      // manager, whose save opens a cycle below.
      return remindersSilenced({ stage: stage as VerificationStage, status })
        ? { ...data, nextCheckAt: null }
        : data
    }
    declareActor(req, EVENT_MACHINE, 'hook:save')
    return {
      ...data,
      verificationStage: 'unverified',
      nextCheckAt: resolveNextCheckAt({ stage: 'unverified', schedule, inactive }),
    }
  }

  // Null for a deleted account. A failed read refuses the save, not a default cadence.
  const manager = await req.payload.findByID({
    collection: 'managers',
    id: managerId,
    depth: 0,
    disableErrors: true,
    overrideAccess: true,
    req,
  })

  // Adoption: a manager taking on a listing the community had not vouched for, or had
  // voted down. It lands published as well as verified (#1120 decision 4) — a manager
  // vouching for a class is what puts it back on the map, and leaving it hidden made the
  // adoption invisible to everyone but its new manager.
  const adopted = isPreAdoptionStage(originalDoc?.verificationStage)
  declareActor(req, EVENT_MACHINE, adopted ? 'adoption' : 'hook:save')

  return {
    ...data,
    ...computeVerifyFields({
      method: 're-save',
      by: actorFromUser(req.user),
      frequency: managerCadence(manager),
      schedule,
      inactive,
      // Adoption publishes; otherwise the manager's own save choice decides,
      // and a draft opens no reminder cycle (#1120 decision 3).
      status: adopted ? 'published' : status,
      now: new Date(),
    }),
    ...(adopted ? { _status: 'published' } : {}),
  }
}

/**
 * The schedule this save lands on: an explicit patch value wins over the stored one.
 *
 * Read from `{ ...originalDoc, ...data }` rather than off `schedule.lastDate`, because a
 * collection `beforeChange` hook runs before the field hook that writes that column, so
 * the stored value is not current yet.
 */
function mergedSchedule(
  data: Record<string, unknown>,
  originalDoc: Record<string, unknown> | undefined,
): Partial<EventSchedule> | null {
  const original = originalDoc?.schedule as Partial<EventSchedule> | null | undefined
  const incoming = data?.schedule as Partial<EventSchedule> | null | undefined
  if (!incoming && !original) return null
  return { ...original, ...incoming } as Partial<EventSchedule>
}

/**
 * Whether this save brings a `finished` event back to life — it extends the schedule past
 * now, a never-ending recurrence included. The public feeds filter on `schedule.lastDate`
 * (#603), so without reviving the stage too the event sits publicly listed, never
 * re-verified, and counted *inactive* by the Atlas manager sidebar.
 */
function revivesFinishedEvent(schedule: Partial<EventSchedule> | null): boolean {
  if (!schedule) return false
  const lastDate = lastOccurrenceEnd(schedule)
  return lastDate === null || new Date(lastDate) >= new Date()
}
