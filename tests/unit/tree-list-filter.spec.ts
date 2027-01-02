import { stringify } from 'qs-esm'
import { describe, expect, it } from 'vitest'

import { hasFilter } from '@/components/admin/TreeTable/config'

/** The params Next hands a page, from the query Payload's list writes to the address. */
const address = (query: object) => Object.fromEntries(new URLSearchParams(stringify(query)))

describe('hasFilter', () => {
  it('reads none from a list nobody narrowed', () => {
    expect(hasFilter(undefined)).toBe(false)
    expect(hasFilter(address({ columns: '["label"]', depth: 1, limit: 5000 }))).toBe(false)
  })

  it('reads none from what a cleared search or filter leaves, or a filter with no value yet', () => {
    expect(hasFilter(address({ search: undefined, where: { or: [] } }))).toBe(false)
    const unset = { or: [{ and: [{ level: { equals: undefined } }] }] }
    expect(hasFilter(address({ where: unset }))).toBe(false)
  })

  it('reads a search, a filter the builder wrote, and one a link carries', () => {
    expect(hasFilter(address({ search: 'Harbourton' }))).toBe(true)
    const built = { or: [{ and: [{ level: { equals: 'city' } }] }] }
    expect(hasFilter(address({ where: built }))).toBe(true)
    expect(hasFilter(address({ where: { level: { equals: 'city' } } }))).toBe(true)
  })
})
