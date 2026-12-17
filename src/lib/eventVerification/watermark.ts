/**
 * The `nextCheckAt` watermark rule — the single definition of "when does the
 * ExpireEvents job next need to look at this event", shared by every writer:
 * the verify op, the save hook, the job's own stage advances, and the Atlas
 * importer.
 *
 * Kept apart from the cadence helpers in `./periods` (which it consumes as one
 * input) because this is the load-bearing rule: the job's only query is
 * `nextCheckAt <= now`, so a transition exists if and only if it is expressed
 * here.
 */

import { lastOccurrenceEnd } from '@/lib/schedule/scheduleHooks'
import type { EventSchedule } from '@/types/schedule'

import { isPreAdoptionStage, stageAction, type VerificationStage } from './stages'

/**
 * How long a `finished` event's page keeps resolving before the retention
 * transition trashes it: 6 months after the end of its schedule. A finished
 * event stays published so old Atlas links keep working (#603) — but not
 * forever; after this window the listing is stale clutter.
 */
export const FINISHED_RETENTION_MONTHS = 6

/** Add whole months to `from` (calendar-aware, so it lands on the same day-of-month). */
function addMonths(from: Date, months: number): Date {
  const result = new Date(from)
  result.setUTCMonth(result.getUTCMonth() + months)
  return result
}

/**
 * When a `finished` event reached from `from` is trashed.
 *
 * Exported for the save hook: restoring an event from the trash has to run its
 * retention from the restore, not from the schedule's end — that one is already
 * behind us, which is why the event was trashed in the first place (#1116).
 */
export function retentionFrom(from: Date): string {
  return addMonths(from, FINISHED_RETENTION_MONTHS).toISOString()
}

/**
 * Whether the reminder ladder is silent on this class: a draft on a stage that
 * sends reminders.
 *
 * ⚠ **One predicate, because the job reads it too.** The watermark rule below
 * keeps such a row out of the due query from its next save on, and
 * `ExpireEvents` applies the same answer to a row written before the rule
 * existed — two spellings would be free to disagree on exactly those rows.
 */
export function remindersSilenced(args: {
  stage: VerificationStage
  status?: string | null
}): boolean {
  return args.status === 'draft' && stageAction(args.stage).kind === 'remind'
}

export interface NextCheckAtInput {
  /** The stage the event is landing on. */
  stage: VerificationStage
  /**
   * When this stage's own clock runs out — the re-verification date for a
   * managed event, or the next reminder step. Omitted for stages whose only
   * deadline comes from the schedule.
   */
  stageDeadline?: Date | null
  /** The event's schedule (merged, if this is a partial write). */
  schedule?: Partial<EventSchedule> | null
  inactive?: boolean | null
  /** The event's publish state, which decides whether reminders run at all. */
  status?: string | null
  /** Injected clock — the `finished` retention fallback needs a reference point. */
  now?: Date
}

/**
 * The next moment the ExpireEvents job must look at this event — `null` when it never needs
 * looking at again.
 *
 * `nextCheckAt` is a **watermark**, not a reminder date: the job's only query is
 * `nextCheckAt <= now`, so a stage transition is reachable only if it is expressed here, and
 * every row not yet due is future-dated or null — querying `schedule.lastDate < now` instead
 * would match every event that ever ended, forever. `null` means "no scheduled transition
 * exists", never "unknown": only a pre-adoption stage with no schedule end and a draft on a
 * reminder stage reach it, pinned over every stage by `tests/unit/next-check-at.spec.ts`.
 */
export function resolveNextCheckAt(input: NextCheckAtInput): string | null {
  const { stage, stageDeadline, schedule, inactive, status, now = new Date() } = input

  // Dormant events have no schedule to run out — nothing schedule-driven can
  // happen to them, so only a stage deadline can bring them back.
  const scheduleEnd = inactive ? null : scheduleEndDate(schedule)

  if (isPreAdoptionStage(stage)) return scheduleEnd?.toISOString() ?? null

  // Retention runs from the schedule's end where there is one, else from the
  // moment it finished — so a finished event always has a date to be trashed on.
  if (stage === 'finished') return retentionFrom(scheduleEnd ?? now)

  // A hidden class is nobody's to chase: the ladder asks whether a *listed* class is still
  // running, and chasing a class nobody can see ends in unpublishing what is already
  // unpublished (#1120 decision 3). Only the ladder is silenced — `expired` is unpublished
  // by the ladder itself, and its trash countdown is what finally clears it.
  if (remindersSilenced({ stage, status })) return null

  // The earlier of the stage's own deadline and the schedule's end, so an event finishes
  // the day after its last occurrence rather than waiting out a cadence.
  const deadlines = [stageDeadline, scheduleEnd].filter((date): date is Date => date != null)
  if (deadlines.length === 0) return null
  return new Date(Math.min(...deadlines.map((date) => date.getTime()))).toISOString()
}

/**
 * End of the schedule's final occurrence, or null when it never ends.
 *
 * Computed through `lastOccurrenceEnd`, never read off the stored `schedule.lastDate`: a
 * collection `beforeChange` runs before the field hook that writes that column, and an
 * un-backfilled NULL would read as "never ends".
 */
function scheduleEndDate(schedule: Partial<EventSchedule> | null | undefined): Date | null {
  if (!schedule?.firstDate) return null
  const lastDate = lastOccurrenceEnd(schedule)
  return lastDate == null ? null : new Date(lastDate)
}
