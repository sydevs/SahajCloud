/**
 * The pure half of `audit-region-parents.ts` (#1316).
 *
 * Judged with the `levelTakesParent` the `requireParent` hook reads, so the audit cannot disagree
 * with the guard about which levels are exempt.
 */
import type { Region } from '../src/payload-types'

import { levelTakesParent } from '../src/collections/Regions/regionLevels'
import { relationId } from '../src/plugins/access/documentManagers'

/**
 * The columns the audit selects.
 *
 * ⚠ **`level` and `parent` stay loose, where `id` and `label` are the generated ones.** A stored row
 * can carry a level this build no longer declares, which is the case the audit must forgive rather
 * than fail to type, and `parent` arrives as an id, a numeric string or a populated row depending
 * on the read — `relationId` is what narrows it.
 */
export type RegionParentRow = Pick<Region, 'id' | 'label'> & {
  level?: string | null
  parent?: unknown
}

/**
 * Which rows break the invariant `requireParent` enforces: a level that takes a parent, holding
 * none.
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
