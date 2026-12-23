import type { CollectionBeforeChangeHook } from 'payload'

import { circleBbox, withMinimumSide } from '@/lib/geography/bbox'
import { lookupMapboxPoint } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import type { Region } from '@/payload-types'
import { capture } from '@/plugins/sentry/capture'

import { isoCodeOrNull } from './requireIsoCodeShape'

/**
 * Gives a Mapbox-identified region its own point in `latitude` / `longitude`, so the atlas
 * can place an online class at its city. A manual region keeps what was typed — those
 * columns are its only source of geometry.
 *
 * ⚠ **A save cascades, so one country costs a lookup per point-less descendant.**
 * `nestedDocsPlugin` resaves the whole subtree below a changed region, and each lookup runs
 * inside that one request, serially, bounded at about 25 s each by the geocoder's retries.
 * Until `scripts/backfill-region-points.ts` has run, renaming a country is the slow save.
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
  // Every place but a venue gets a `bbox`: Mapbox's own box, or a manual region's circle
  // boxed with no request. ⚠ **A missing box alone asks Mapbox nothing**: an address has
  // none, and a cascade resaving a whole country would otherwise look up every row beneath
  // it. A row predating the field takes its box from `scripts/backfill-region-points.ts`.
  const boxed = own('level') !== 'venue'
  if (isManualMapboxId(mapboxId)) {
    return {
      ...data,
      bbox: boxed ? circleBbox(own('latitude'), own('longitude'), own('radius')) : null,
    }
  }

  // Anything the gate below returns on is a write that needs no point, and costs no request.
  const idChanged = data.mapboxId !== undefined && data.mapboxId !== originalDoc?.mapboxId
  const levelChanged = data.level !== undefined && data.level !== originalDoc?.level
  const missing = own('latitude') == null || own('longitude') == null
  if (!idChanged && !levelChanged && !missing) return data

  const outcome = await lookupMapboxPoint(mapboxId)
  if (outcome.status === 'found') {
    // A country or state takes its `isoCode` on a new place, or where it has none yet; a code
    // the same write changes is the editor's and stays. ⚠ **This runs after validation**, so
    // `isoCodeOrNull` is what holds a code Mapbox sends to the field's own shape, and drops
    // one that fails it.
    const current = own('isoCode')
    const typed = data.isoCode !== undefined && data.isoCode !== (originalDoc?.isoCode ?? null)
    const isoCode = isoCodeOrNull(outcome.isoCode, own('level'))
    const takesCode = !!isoCode && !typed && (idChanged || !current)
    return {
      ...data,
      // ⚠ **The coordinate fields hide themselves unless the location is manual
      // (`admin.condition`), which hides them from the form only.** Payload still stores a
      // value written here — `tests/int/region-points.int.spec.ts` reads the row back.
      latitude: outcome.latitude,
      longitude: outcome.longitude,
      bbox: boxed ? withMinimumSide(outcome.bbox) : null,
      ...(takesCode && { isoCode }),
    }
  }

  // ⚠ **A failed lookup never blocks the save.** A vendor outage or a missing token must
  // not stop a manager creating a region, so the failure is reported at `warning`, the
  // coordinates stay as they were (null on a create), and a new id clears the box. The next
  // save of the row, or `scripts/backfill-region-points.ts`, fills them.
  capture({
    message: `Region point lookup failed (${outcome.status}); the region was saved without one`,
    level: 'warning',
    extra: { ...outcome, mapboxId, regionId: originalDoc?.id },
    logger: req.payload.logger,
  })
  // The previous place's box would narrow the new one's search.
  return idChanged || !boxed ? { ...data, bbox: null } : data
}
