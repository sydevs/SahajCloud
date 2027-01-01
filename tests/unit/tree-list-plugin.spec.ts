/**
 * What `treeListPlugin` applies, and what it leaves alone.
 */
import type { CollectionConfig, Config } from 'payload'

import { describe, expect, it } from 'vitest'

import { TREE_LIMIT } from '@/components/admin/TreeTable/config'
import { treeListPlugin } from '@/plugins/treeList'

const built = (collection: Partial<CollectionConfig>): CollectionConfig => {
  const config = { collections: [{ slug: 'regions', fields: [], ...collection }] } as Config
  return (treeListPlugin(config) as Config).collections![0]!
}

const tree = { custom: { tree: { parentField: 'parent' } } }

describe('treeListPlugin', () => {
  it('applies the view, the page size and the select API to a declaring collection', () => {
    const { admin } = built({ admin: tree })
    expect(admin?.components?.views?.list).toEqual({
      Component: '@/components/admin/TreeTable/TreeListView',
    })
    // One size on offer: a smaller page would split the tree.
    expect(admin?.pagination).toEqual({ defaultLimit: TREE_LIMIT, limits: [TREE_LIMIT] })
    expect(admin?.enableListViewSelectAPI).toBe(true)
  })

  it('keeps the components a declaring collection registered itself', () => {
    const { admin } = built({
      admin: { ...tree, components: { edit: { editMenuItems: ['@/menu'] } } },
    })
    expect(admin?.components?.edit?.editMenuItems).toEqual(['@/menu'])
  })

  it('leaves a collection that declares no tree untouched', () => {
    const { admin } = built({ admin: { custom: { retention: {} } } })
    expect(admin?.components).toBeUndefined()
    expect(admin?.pagination).toBeUndefined()
    expect(admin?.enableListViewSelectAPI).toBeUndefined()
  })
})
