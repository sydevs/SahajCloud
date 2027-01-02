import type { CollectionConfig, Plugin } from 'payload'

import { TREE_LIMIT, type TreeListConfig } from '@/components/admin/TreeTable/config'

const TREE_LIST_VIEW = '@/components/admin/TreeTable/TreeListView'

const declaresTree = (collection: CollectionConfig): boolean =>
  Boolean((collection.admin?.custom as TreeListConfig | undefined)?.tree)

function withTreeList(collection: CollectionConfig): CollectionConfig {
  const { components } = collection.admin ?? {}
  return {
    ...collection,
    admin: {
      ...collection.admin,
      // Read only the columns shown: otherwise Payload reads every field of every row.
      enableListViewSelectAPI: true,
      // One size on offer, because Payload remembers each manager's choice and a
      // smaller page would split the tree.
      pagination: { defaultLimit: TREE_LIMIT, limits: [TREE_LIMIT] },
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
 * Draws the list of every collection declaring `admin.custom.tree` as a tree.
 *
 * A plugin, because the view, the page size and the select API only work
 * together: a collection declares the tree, and gets all three.
 */
export const treeListPlugin: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((c) => (declaresTree(c) ? withTreeList(c) : c)),
})
