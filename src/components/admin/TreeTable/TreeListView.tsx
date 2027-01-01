import type { ListViewServerProps, TypedLocale } from 'payload'

import { relationId } from '@/lib/utilities/relationId'

import { hasFilter, type TreeListConfig } from './config'
import { TreeList } from './TreeList'

/**
 * The list view of a collection that declares `admin.custom.tree`: reads each
 * listed document's parent, and hands the rest to `TreeList`.
 */
const TreeListView = async ({
  // ⚠ Server props, each named so `clientProps` leaves it out: a collection
  // config or a locale reaching a client component throws.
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
  permissions: _permissions,
  searchParams,
  user,
  visibleEntities: _visibleEntities,
  ...clientProps
}: ListViewServerProps) => {
  // Payload's own flat table in the trash, for a search or filter, whose matches a
  // collapsed parent could hide, and for a page that does not hold every row: an
  // old link's `limit`, say, which would otherwise draw part of a tree.
  const split = data.totalDocs > data.docs.length
  if (clientProps.viewType !== 'list' || split || hasFilter(searchParams)) {
    return <TreeList {...clientProps} />
  }

  const { parentField } = (collectionConfig.admin.custom as TreeListConfig).tree
  // ⚠ The list's own read selects only the columns it shows
  // (`admin.enableListViewSelectAPI`), so its rows carry no parent.
  const ids = (data?.docs ?? []).map((doc: { id: number | string }) => doc.id)
  const { docs } = ids.length
    ? await payload.find({
        collection: clientProps.collectionSlug,
        depth: 0,
        // As the list's own read does, so a drafted move shows under its new parent.
        draft: true,
        // ⚠ Roles are per-locale: without this, a manager with no role in the
        // default locale is refused the parents (#701, `docs/rules/access.md`).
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
