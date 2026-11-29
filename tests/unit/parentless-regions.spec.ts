import { describe, expect, it } from 'vitest'

import { parentlessReport } from '@/collections/Regions/parentlessRegions'
import { ALLOWED_PARENT_LEVELS } from '@/collections/Regions/parentLevels'

/**
 * The decision half of `scripts/audit-region-parents.ts`. What makes it worth
 * a spec is that the audit and `requireParent` must agree on which levels are
 * exempt: a level the audit forgives is a row the hook would refuse, reported
 * as healthy.
 */
describe('parentlessReport', () => {
  it('reports a row at every level that takes a parent, and no country', () => {
    // Derived from the table, so a new level joins this case by itself.
    const levels = Object.keys(ALLOWED_PARENT_LEVELS)
    const rows = [
      { id: 1, level: 'country', parent: null },
      ...levels.map((level, index) => ({ id: index + 2, level, parent: null })),
    ]

    const report = parentlessReport(rows)
    expect(report.total).toBe(rows.length)
    expect(report.rows.map((row) => row.level)).toEqual(levels)
  })

  it('forgives a row whose parent is set, in either shape Payload returns', () => {
    const report = parentlessReport([
      { id: 1, level: 'city', parent: 7 },
      // A populated relationship at depth > 0, and the numeric string a raw
      // read can carry.
      { id: 2, level: 'venue', parent: { id: 8 } },
      { id: 3, level: 'region', parent: '9' },
    ])
    expect(report.rows).toEqual([])
  })

  it('forgives an unknown or missing level rather than reporting it', () => {
    // The hook lets one through too, so the audit must not claim a fix is due.
    const report = parentlessReport([
      { id: 1, level: null, parent: null },
      { id: 2, parent: null },
      { id: 3, level: 'district', parent: null },
    ])
    expect(report.rows).toEqual([])
  })
})
