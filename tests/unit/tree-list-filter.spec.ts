import { describe, expect, it } from 'vitest'

import { hasFilter } from '@/components/admin/TreeTable/config'

describe('hasFilter', () => {
  it('reads no filter from the empty shapes a cleared builder leaves', () => {
    // `WhereBuilder.removeCondition` sends the last of these, and `sanitizeQuery`
    // keeps it: it has a key, so counting keys held the flat table open.
    expect(hasFilter(undefined)).toBe(false)
    expect(hasFilter({})).toBe(false)
    expect(hasFilter({ or: [] })).toBe(false)
  })

  it('reads a filter the builder wrote, and one a deep link carries', () => {
    expect(hasFilter({ or: [{ and: [{ level: { equals: 'city' } }] }] })).toBe(true)
    expect(hasFilter({ level: { equals: 'city' } })).toBe(true)
  })
})
