import type { TreeListConfig } from './config'
import type { ListViewServerProps, TypedLocale } from 'payload'

import { relationId } from '@/lib/utilities/relationId'

import { TreeList } from './TreeList'

/**
 * The server half of a nested collection's tree list: which row sits under which.
 *
 * Everything else the view needs is already a client prop, and only those are
 * passed on: a collection config or a locale reaching a client component throws.
 */
const TreeListView = async ({
  // Server props, none of which crosses to the client.
  collectionConfig,
  data,
  documentSubViewType: _documentSubViewType,
  i18n: _i18n,
  id: _id,
  limit: _limit,
  listSearchableFields: _listSearchableFields,
  locale,
  params: _params,
  payload,
  searchParams: _searchParams,
  user,
  visibleEntities: _visibleEntities,
  ...clientProps
}: ListViewServerProps) => {
  const { parentField } = (collectionConfig.admin.custom as TreeListConfig).tree
  // ⚠ The list's own read selects the columns it shows and nothing else
  // (`transformColumnsToSelect`, under `admin.enableListViewSelectAPI`), so no
  // row it hands the view carries a parent — and without that flag the read
  // would carry every column of every row instead.
  const ids = (data?.docs ?? []).map((doc: { id: number | string }) => doc.id)
  const { docs } = ids.length
    ? await payload.find({
        collection: clientProps.collectionSlug,
        depth: 0,
        // The list's own read passes this, so a drafted move nests where the draft says.
        draft: true,
        // ⚠ The admin locale, as the list's own read names it: a role gate is
        // per-locale, and a read naming none resolves the default — denying a
        // manager whose roles live elsewhere, who would then see a flat list
        // (#701, `docs/rules/access.md`).
        locale: locale?.code as TypedLocale | undefined,
        overrideAccess: false,
        pagination: false,
        select: { [parentField]: true },
        trash: true,
        user,
        where: { id: { in: ids } },
      })
    : { docs: [] }

  const parentById = Object.fromEntries(
    docs.map((doc) => [
      String(doc.id),
      relationId((doc as unknown as Record<string, unknown>)[parentField]),
    ]),
  )

  return <TreeList {...clientProps} parentById={parentById} />
}

export default TreeListView
