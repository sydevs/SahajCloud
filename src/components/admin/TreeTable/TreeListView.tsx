import type { DocumentTreeConfig } from './DocumentTree'
import type { ListViewServerProps } from 'payload'

import { relationId } from '@/lib/utilities/relationId'

import { TreeList } from './TreeList'

/**
 * The server half of a nested collection's tree list: which row sits under which.
 *
 * ⚠ **The list's own read selects the columns it shows and nothing else**
 * (`transformColumnsToSelect`, under `admin.enableListViewSelectAPI`), so the
 * parent column is absent from every row Payload hands the view — and without
 * the flag the read would carry every column of every row instead. So the
 * parents are read here, one indexed column over the ids already on the page.
 *
 * Everything else the view needs is already a client prop, and only those are
 * passed on: a collection config or a locale reaching a client component throws.
 */
const TreeListView = async ({
  // Server props, none of which crosses to the client.
  collectionConfig: _collectionConfig,
  data,
  documentSubViewType: _documentSubViewType,
  i18n: _i18n,
  id: _id,
  limit: _limit,
  listSearchableFields: _listSearchableFields,
  locale: _locale,
  params: _params,
  parentField,
  payload,
  searchParams: _searchParams,
  user,
  visibleEntities: _visibleEntities,
  ...clientProps
}: DocumentTreeConfig & ListViewServerProps) => {
  const ids = (data?.docs ?? []).map((doc: { id: number | string }) => doc.id)
  const { docs } = ids.length
    ? await payload.find({
        collection: clientProps.collectionSlug,
        depth: 0,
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
