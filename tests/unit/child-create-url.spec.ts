import { describe, expect, it } from 'vitest'

import { childCreateUrl } from '@/lib/utilities/childCreateUrl'

describe('childCreateUrl', () => {
  // `RegionCreatePrefill` reads `parent` and `childLevel` by these names.
  it('builds a create URL that names the parent and the extra params', () => {
    expect(childCreateUrl('regions', 42, { childLevel: 'city' })).toBe(
      '/admin/collections/regions/create?parent=42&childLevel=city',
    )
  })

  it('takes a string id and no params', () => {
    expect(childCreateUrl('pages', '7')).toBe('/admin/collections/pages/create?parent=7')
  })
})
