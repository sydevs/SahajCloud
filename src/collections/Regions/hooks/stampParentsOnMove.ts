import type { CollectionAfterChangeHook } from 'payload'

import { stampRegionChains } from '@/lib/atlas/stampRegionChains'
import { relationId } from '@/lib/utilities/relationId'

/**
 * `afterChange`: when a region moves to another parent, stamp the old parent's chain and the
 * new one's (#1427). The classes beneath the region leave one parent's list and join the other's,
 * as they do when a class moves, so both dates must move. The moved region's own date is
 * `stampContentChange`'s. After the save, in its transaction (`req`): a move that validation
 * refuses stamps nothing, even in a bulk write, which goes on past a document it refused.
 */
export const stampParentsOnMove: CollectionAfterChangeHook = async ({
  data,
  doc,
  operation,
  previousDoc,
  req,
}) => {
  if (operation !== 'update' || !previousDoc || data.parent === undefined) return doc
  const from = relationId(previousDoc.parent)
  const to = relationId(data.parent)
  if (from !== to) await stampRegionChains(req, [from, to])
  return doc
}
