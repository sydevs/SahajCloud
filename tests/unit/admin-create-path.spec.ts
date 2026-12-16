import { describe, expect, it } from 'vitest'

import { adminCreatePath } from '@/lib/utilities/adminCreatePath'

describe('adminCreatePath', () => {
  // `RegionCreatePrefill` reads `parent` and `childLevel` by these names.
  it('names every param the caller gives it', () => {
    expect(adminCreatePath('regions', { childLevel: 'city', parent: 42 })).toBe(
      '/admin/collections/regions/create?childLevel=city&parent=42',
    )
  })

  it('takes a different key, and a string id', () => {
    expect(adminCreatePath('imports', { targetRegion: '7' })).toBe(
      '/admin/collections/imports/create?targetRegion=7',
    )
  })

  it('omits the query where there are no params', () => {
    expect(adminCreatePath('pages')).toBe('/admin/collections/pages/create')
  })
})
