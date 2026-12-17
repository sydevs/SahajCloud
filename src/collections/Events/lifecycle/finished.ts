import type { Where } from 'payload'

/**
 * The `where` form of "this event has not finished", which keeps finished events out
 * of the public feeds (`GET /api/events/geojson`, and `GET /api/events` for clients).
 *
 * A finished event stays **published** (#603): its Atlas page must keep resolving
 * for a late seeker on an old link, and `webPath` / `webUrl` are publish-gated.
 * Nothing unpublishes it, so this predicate alone keeps it off the map.
 *
 * The SQL counterpart of `shouldFinish` in `@/lib/schedule/scheduleStatus`, which
 * a `where` cannot call. `tests/unit/schedule-status.spec.ts` pins the two to the
 * same answers.
 */
export function notFinishedWhere(now: Date): Where {
  return {
    or: [
      // Dormant by design, so never finished.
      { inactive: { equals: true } },
      // The recurrence never ends, or the row predates the backfill. Both stay visible.
      { 'schedule.lastDate': { exists: false } },
      // Otherwise the final occurrence's local day must not be behind us.
      { 'schedule.lastDate': { greater_than_equal: now.toISOString() } },
    ],
  }
}

/** AND a filter onto a caller's `where`, dropping an absent/empty one. */
export function andWhere(caller: Where | undefined, filter: Where): Where {
  return caller && Object.keys(caller).length > 0 ? { and: [caller, filter] } : filter
}
