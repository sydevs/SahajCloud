/**
 * Schedule-derived event status — the single definition of "this event has
 * finished", shared by the ExpireEvents job (which marks it `finished`), the
 * registration gate (which refuses a registration), and the public event feeds
 * (which drop it — `notFinishedWhere` in `@/collections/Events/lifecycle/finished`).
 *
 * "Finished" means the stored `schedule.lastDate` — end of the final occurrence's
 * local day, from `lastOccurrenceEnd` — is in the past; `null` means the recurrence
 * never ends, so it never finishes. `inactive` events are exempt: dormant by design
 * and carrying no schedule, every one of them would otherwise falsely "finish".
 */

import type { EventSchedule } from '@/types/schedule'

import { lastOccurrenceEnd } from './scheduleHooks'

/** Minimal shape the finished-check reads off an event. */
export interface FinishCheckInput {
  inactive?: boolean | null
  schedule?: Partial<EventSchedule> | null
}

/**
 * Whether an event's schedule has run out (Atlas `should_finish?`).
 *
 * Computed from the schedule sub-fields via `lastOccurrenceEnd`, not read off the
 * stored `schedule.lastDate` column: the column is that function's projection, so
 * the two agree, but computing needs no backfill to have run — an un-backfilled
 * NULL column reads as "never ends", and the event would never finish.
 *
 * The SQL counterpart is `notFinishedWhere`, which *must* use the column;
 * `tests/unit/schedule-status.spec.ts` pins the two to the same answers.
 */
export function shouldFinish(event: FinishCheckInput, now: Date = new Date()): boolean {
  if (event.inactive) return false
  const schedule = event.schedule
  if (!schedule?.firstDate) return false
  const lastDate = lastOccurrenceEnd(schedule)
  return lastDate != null && new Date(lastDate) < now
}
