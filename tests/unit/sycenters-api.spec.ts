import { describe, expect, it } from 'vitest'

import { cacheEntry } from '@/plugins/eventImport/sycenters/api'

describe('cacheEntry', () => {
  it('reads a well-formed entry whole', () => {
    expect(cacheEntry({ id: 7, name: 'Pune:Hall', lat: 18.5 })).toEqual({
      id: 7,
      name: 'Pune:Hall',
      lat: 18.5,
    })
  })

  it('keeps the id of an entry it cannot read, so the centre still counts as listed', () => {
    expect(cacheEntry({ id: 7, lat: 'north' })).toEqual({ id: 7 })
  })

  it('drops an entry with no id', () => {
    expect(cacheEntry({ name: 'Pune:Hall' })).toBeNull()
  })
})
