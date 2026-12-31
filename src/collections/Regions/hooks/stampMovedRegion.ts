import type { CollectionAfterChangeHook } from 'payload'

import { stampRegionChains } from '@/lib/atlas/stampRegionDates'
import { relationId } from '@/lib/utilities/relationId'

/**
 * `afterChange`: when a region moves to another parent, date it, the old parent and the new one,
 * with their ancestors (#1427). The classes beneath it leave one list and join the other with their
 * own dates unmoved. After the save, so a move that validation refuses dates nothing, even in a
 * bulk write, which goes on past a document it refused.
 */
export const stampMovedRegion: CollectionAfterChangeHook = async ({
  data,
  doc,
  operation,
  previousDoc,
  req,
}) => {
  if (operation !== 'update') return doc
  const from = relationId(previousDoc.parent)
  const to = relationId(data.parent)
  if (from !== to) await stampRegionChains(req, [doc.id, from, to])
  return doc
}
