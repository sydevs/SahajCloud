import type { CollectionAfterChangeHook } from 'payload'

import type { Region } from '@/payload-types'

import { nameRegion, namedFromMapbox } from '../nameRegion'

/**
 * afterChange: name a region on the atlas in every locale (`nameRegion`) when it is created or
 * gets a new place or level, from the answer `fillRegionPoint` fetched for the same save.
 */
export const namePlace: CollectionAfterChangeHook<Region> = async ({
  data,
  doc,
  operation,
  previousDoc,
  req,
}) => {
  const changed = (key: 'mapboxId' | 'level') =>
    data[key] !== undefined && data[key] !== previousDoc?.[key]
  // A new venue or manual place has no name on the atlas to write.
  const created = operation === 'create' && namedFromMapbox(doc)
  if (created || (operation === 'update' && (changed('mapboxId') || changed('level')))) {
    await nameRegion({ req, region: doc })
  }
  return doc
}
