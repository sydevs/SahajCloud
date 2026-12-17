import type { CollectionBeforeOperationHook, Where } from 'payload'

import { isVersionsRead } from '@/lib/utilities/versionsRead'
import { isTrustedReq } from '@/plugins/usage/hooks'

import { andWhere, notFinishedWhere } from '../lifecycle/finished'

/**
 * beforeOperation hook: keep finished events out of an API client's **list** reads by
 * default.
 *
 * Finished events stay published (#603) so their Atlas pages keep resolving, which makes
 * this filter the only thing keeping them out of `GET /api/events`. Each guard below says
 * what it exempts; a `where` already naming `schedule.lastDate` is the explicit opt-out,
 * so a client asking for past events gets them. The geojson feed trips that opt-out with
 * its own unconditional filter, which is the stricter of the two.
 */
export const excludeFinishedEvents: CollectionBeforeOperationHook = ({ operation, args }) => {
  if (operation !== 'read' && operation !== 'count') return args
  // A versions read arrives as `read` too, and cannot carry a document filter:
  // `schedule.lastDate` is not a queryable path there, and `findVersions` is the one that
  // reached that 400 (#745).
  if (isVersionsRead(operation, args)) return args
  // `findByID` arrives as `read` too, but carries an `id` — leave it alone, so
  // `GET /api/events/{id}` still resolves a finished event.
  if ('id' in args) return args
  // Only an API client's own query is filtered: admin, the Atlas manager sidebar and job
  // reads legitimately need to see finished events.
  if (args.req?.user?.collection !== 'clients') return args
  // A forwarded internal lookup (asTrustedReq) must see the true state so it can
  // answer precisely — `gateRegistration`, on `POST /api/user-submissions`, tells
  // "no such event" (404) from "this event has ended" (409).
  if (isTrustedReq(args.req)) return args

  const where = args.where as Where | undefined
  if (referencesLastDate(where)) return args

  args.where = andWhere(where, notFinishedWhere(new Date()))
  return args
}

/**
 * Whether a `where` tree mentions `schedule.lastDate`, recursing through `and` / `or`.
 *
 * Only the dotted path is checked: Payload's query validation rejects the nested-group
 * shape (`where[schedule][lastDate][…]`) with "path cannot be queried" before the read
 * runs, so `where[schedule.lastDate][…]` is the sole way to name the column.
 */
function referencesLastDate(where: Where | undefined): boolean {
  if (!where || typeof where !== 'object') return false

  for (const [key, value] of Object.entries(where)) {
    if (key === 'schedule.lastDate') return true
    if ((key === 'and' || key === 'or') && Array.isArray(value)) {
      if (value.some((clause) => referencesLastDate(clause as Where))) return true
    }
  }

  return false
}
