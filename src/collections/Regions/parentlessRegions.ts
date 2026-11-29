import { relationId } from '@/plugins/access/documentManagers'

import { levelTakesParent } from './parentLevels'

/** The columns `scripts/audit-region-parents.ts` selects. */
export interface RegionParentRow {
  id: number
  name?: string | null
  level?: string | null
  parent?: unknown
}

/**
 * Which rows break the invariant `requireParent` enforces: a level that takes
 * a parent, holding none.
 *
 * The decision half of `scripts/audit-region-parents.ts`, so it can be tested
 * without a database. It reads the same `levelTakesParent` the hook does, so
 * the audit cannot disagree with the guard about which levels are exempt.
 */
export function parentlessReport(rows: RegionParentRow[]): {
  total: number
  rows: RegionParentRow[]
} {
  return {
    total: rows.length,
    rows: rows.filter((row) => levelTakesParent(row.level) && relationId(row.parent) === null),
  }
}
