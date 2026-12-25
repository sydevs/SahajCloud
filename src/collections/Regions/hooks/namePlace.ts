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
  // A level change renames it only where it makes it a venue or stops it being one, so a level
  // saved while Mapbox is down cannot clear a place's names.
  const placeChanged = data.mapboxId !== undefined && data.mapboxId !== previousDoc?.mapboxId
  const venueChanged = !!previousDoc && namedFromMapbox(previousDoc) !== namedFromMapbox(doc)
  // A new venue or manual place has no name on the atlas to write.
  const created = operation === 'create' && namedFromMapbox(doc)
  if (created || (operation === 'update' && (placeChanged || venueChanged))) {
    await nameRegion({ req, region: doc })
  }
  return doc
}
