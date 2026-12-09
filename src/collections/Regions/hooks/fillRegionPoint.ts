import type { CollectionBeforeChangeHook } from 'payload'

import { lookupMapboxPoint } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import type { Region } from '@/payload-types'
import { capture } from '@/plugins/sentry/capture'

import { circleBbox, withMinimumSide } from '../regionBbox'
import { isoCodeOrNull } from './requireIsoCodeShape'

/**
 * Gives a Mapbox-identified region its own point in `latitude` / `longitude`,
 * so the atlas can place an online class at its city. A manual region keeps
 * what was typed — those columns are its only source of geometry.
 *
 * Looks up when the `mapboxId` is a real id and the write sets or changes it,
 * changes the level, or finds either coordinate empty. Anything else is a
 * write that needs no point, and costs no request.
 *
 * The same answer gives a country or state its `isoCode`: on a new place, or
 * where it has none yet. A code the same write
 * changes is the editor's, and stays.
 *
 * It also gives every place but a venue its `bbox`: Mapbox's own box, or a
 * manual region's circle boxed with no request. ⚠ **A missing box alone asks
 * Mapbox nothing**: an address has none, and a cascade resaving a whole country
 * would otherwise look up every row beneath it. A row predating the field takes
 * its box from `scripts/backfill-region-points.ts`.
 *
 * ⚠ **This runs after validation**, so `isoCodeOrNull` is what holds a code Mapbox
 * sends to the field's own shape, and drops one that fails it.
 *
 * ⚠ **A save cascades, so one country costs a lookup per point-less
 * descendant.** `nestedDocsPlugin` resaves the whole subtree below a changed
 * region, and each descendant's lookup runs inside that one request, serially,
 * bounded at about 25 s each by the geocoder's retries. Until
 * `scripts/backfill-region-points.ts` has run, renaming a country is the slow
 * save to expect.
 *
 * ⚠ **A failed lookup never blocks the save.** A vendor outage or a missing
 * token must not stop a manager creating a region, so the failure is reported
 * at `warning`, the coordinates stay as they were (null on a create), and a new
 * id clears the box. The next save of the row, or
 * `scripts/backfill-region-points.ts`, fills them.
 *
 * ⚠ **The coordinate fields hide themselves unless the location is manual
 * (`admin.condition`), and that hides them from the form only.** Payload still
 * stores a value written here — `tests/int/region-points.int.spec.ts` reads the
 * row back to prove it.
 */
export const fillRegionPoint: CollectionBeforeChangeHook<Region> = async ({
  data,
  originalDoc,
  req,
}) => {
  const mapboxId = data.mapboxId ?? originalDoc?.mapboxId
  if (typeof mapboxId !== 'string' || !mapboxId) return data
  const own = <K extends keyof Region>(key: K) =>
    data[key] === undefined ? originalDoc?.[key] : data[key]
  const boxed = own('level') !== 'venue'
  if (isManualMapboxId(mapboxId)) {
    return {
      ...data,
      bbox: boxed ? circleBbox(own('latitude'), own('longitude'), own('radius')) : null,
    }
  }

  const idChanged = data.mapboxId !== undefined && data.mapboxId !== originalDoc?.mapboxId
  const levelChanged = data.level !== undefined && data.level !== originalDoc?.level
  const missing = own('latitude') == null || own('longitude') == null
  if (!idChanged && !levelChanged && !missing) return data

  const outcome = await lookupMapboxPoint(mapboxId)
  if (outcome.status === 'found') {
    const current = own('isoCode')
    const typed = data.isoCode !== undefined && data.isoCode !== (originalDoc?.isoCode ?? null)
    const isoCode = isoCodeOrNull(outcome.isoCode, own('level'))
    const takesCode = !!isoCode && !typed && (idChanged || !current)
    return {
      ...data,
      latitude: outcome.latitude,
      longitude: outcome.longitude,
      bbox: boxed ? withMinimumSide(outcome.bbox) : null,
      ...(takesCode && { isoCode }),
    }
  }

  capture({
    message: `Region point lookup failed (${outcome.status}); the region was saved without one`,
    level: 'warning',
    extra: { ...outcome, mapboxId, regionId: originalDoc?.id },
    logger: req.payload.logger,
  })
  // The previous place's box would narrow the new one's search.
  return idChanged || !boxed ? { ...data, bbox: null } : data
}
