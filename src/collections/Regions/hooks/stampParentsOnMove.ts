import type { CollectionBeforeChangeHook } from 'payload'

import { stampRegionChains } from '@/lib/atlas/stampRegionChains'
import { relationId } from '@/lib/utilities/relationId'

/**
 * `beforeChange`: when a region moves to another parent, stamp the old parent's chain and the
 * new one's (#1427). The classes beneath the region leave one parent's list and join the other's,
 * as they do when a class moves, so both dates must move. The moved region's own date is
 * `stampContentChange`'s. Stamped in the write's transaction (`req`), so a refused move stamps
 * nothing.
 */
export const stampParentsOnMove: CollectionBeforeChangeHook = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  if (operation !== 'update' || !originalDoc || data.parent === undefined) return data
  const from = relationId(originalDoc.parent)
  const to = relationId(data.parent)
  if (from !== to) await stampRegionChains(req, [from, to])
  return data
}
