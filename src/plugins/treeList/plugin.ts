import type { CollectionConfig, Plugin } from 'payload'

import type { TreeListConfig } from '@/components/admin/TreeTable/config'

/**
 * The page a tree is drawn from. The tree draws the rows Payload already
 * fetched, so one page holds the whole collection; above this the list pages
 * and a row whose parent fell on another page is drawn at the top level.
 * shortcut: 500 measured at 2.74 s against 628 regions, raise it when a
 * collection outgrows it.
 */
const TREE_PAGE = { defaultLimit: 500, limits: [25, 50, 100, 250, 500] }

const TREE_LIST_VIEW = '@/components/admin/TreeTable/TreeListView'

const declaresTree = (collection: CollectionConfig): boolean =>
  Boolean((collection.admin?.custom as TreeListConfig | undefined)?.tree)

function withTreeList(collection: CollectionConfig): CollectionConfig {
  const { components } = collection.admin ?? {}
  return {
    ...collection,
    admin: {
      ...collection.admin,
      // What bounds the read that page costs: without it Payload selects every
      // field of every row.
      enableListViewSelectAPI: true,
      pagination: TREE_PAGE,
      components: {
        ...components,
        views: {
          ...components?.views,
          list: { ...components?.views?.list, Component: TREE_LIST_VIEW },
        },
      },
    },
  }
}

/**
 * The list consequences of `admin.custom.tree`, applied together.
 *
 * Three values have to hold at once — the view, the page size and the select
 * API — and a collection declaring them one at a time can half-apply the set:
 * the tree without the page size is ten rows, and the view without the
 * declaration throws. So a collection declares the tree and nothing else.
 */
export const treeListPlugin: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((c) => (declaresTree(c) ? withTreeList(c) : c)),
})
