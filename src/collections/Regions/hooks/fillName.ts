import type { CollectionAfterChangeHook } from 'payload'

import { runQueueSoon } from '@/lib/jobs/runQueueSoon'
import type { Region } from '@/payload-types'

import { namedFromMapbox, nameRegion, placeFound } from '../placeNames'

/**
 * afterChange: fill `name`, what visitors see, on a create, a new place, a level change into or
 * out of venue, a new `label` where Mapbox names nothing, or a save whose own lookup found the
 * place (`nameRegion`). A new English name queues `refreshEventLabels`, since a class
 * auto-titled from the region keeps a stored label.
 */
export const fillName: CollectionAfterChangeHook<Region> = async ({
  data,
  doc,
  operation,
  previousDoc,
  req,
}) => {
  // ⚠ Read from `data` over `previousDoc`, never `doc`: Payload narrows `doc` to the caller's
  // `select` first, so the importer's `select: { label: true }` leaves it no place (#1093).
  const region = { ...previousDoc, ...data, id: doc.id } as Region
  const placeChanged = data.mapboxId !== undefined && data.mapboxId !== previousDoc?.mapboxId
  const venueChanged =
    operation === 'update' && namedFromMapbox(previousDoc) !== namedFromMapbox(region)
  const labelChanged = previousDoc?.label !== region.label && !namedFromMapbox(region)
  // `fillRegionPoint` asks again while a point is missing, so a region saved while Mapbox was
  // down is named by its next save. Nothing else renames, so an outage cannot clear names.
  const found = namedFromMapbox(region) && (await placeFound(req, region.mapboxId))
  if (!(operation === 'create' || placeChanged || venueChanged || labelChanged || found)) {
    return doc
  }
  const englishChanged = await nameRegion({ req, region })

  if (operation !== 'update' || req.context?.fixture || !englishChanged) return doc
  await req.payload.jobs.queue({
    task: 'refreshEventLabels',
    input: { regionId: Number(doc.id) },
    queue: 'default',
    req,
  })
  runQueueSoon({
    payload: req.payload,
    queue: 'default',
    label: 'fillName',
    context: { regionId: doc.id },
    afterCommit: true,
  })
  return doc
}
