import type { CollectionBeforeChangeHook } from 'payload'

import { lookupMapboxPoint } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import type { Region } from '@/payload-types'
import { capture } from '@/plugins/sentry/capture'

import { isoCodeProblem, normaliseIsoCode } from '../isoCode'

/**
 * Gives a Mapbox-identified region its own point in `latitude` / `longitude`,
 * so the atlas can place an online class at its city. A manual region keeps
 * what was typed — those columns are its only source of geometry.
 *
 * Looks up when the `mapboxId` is a real id and the write sets or changes it,
 * or finds either coordinate empty. Anything else is a write that needs no
 * point, and costs no request.
 *
 * The same answer gives a state its `isoCode`, the key its outline is read by:
 * on a new place, or where the state has none yet. A code the same write
 * changes is the editor's, and stays.
 *
 * ⚠ **This runs after validation**, so a code Mapbox sends is held to the
 * field's own check here, and dropped when it fails it.
 *
 * ⚠ **A save cascades, so one country costs a lookup per point-less
 * descendant.** `nestedDocsPlugin` resaves the whole subtree below a changed
 * region, and each descendant's lookup runs inside that one request, serially,
 * bounded at about 25 s each by the geocoder's retries. Until
 * `scripts/backfill-region-points.ts` has run, renaming a country is the slow
 * save to expect.
 *
 * ⚠ **A failed lookup never blocks the save.** A vendor outage or a missing
 * token must not stop a manager creating a region, so the coordinates stay as
 * they were (null on a create) and the failure is reported at `warning`. The
 * next save of the row, or `scripts/backfill-region-points.ts`, fills them.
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
  if (typeof mapboxId !== 'string' || !mapboxId || isManualMapboxId(mapboxId)) return data

  const idChanged = data.mapboxId !== undefined && data.mapboxId !== originalDoc?.mapboxId
  const latitude = data.latitude === undefined ? originalDoc?.latitude : data.latitude
  const longitude = data.longitude === undefined ? originalDoc?.longitude : data.longitude
  const missing = latitude == null || longitude == null
  if (!idChanged && !missing) return data

  const outcome = await lookupMapboxPoint(mapboxId)
  if (outcome.status === 'found') {
    const level = data.level ?? originalDoc?.level
    const current = data.isoCode === undefined ? originalDoc?.isoCode : data.isoCode
    const typed = data.isoCode !== undefined && data.isoCode !== (originalDoc?.isoCode ?? null)
    const isoCode = normaliseIsoCode(outcome.isoCode)
    const takesCode =
      level === 'region' &&
      !!isoCode &&
      !isoCodeProblem(isoCode) &&
      !typed &&
      (idChanged || !current)
    return {
      ...data,
      latitude: outcome.latitude,
      longitude: outcome.longitude,
      ...(takesCode && { isoCode: isoCode as string }),
    }
  }

  capture({
    message: `Region point lookup failed (${outcome.status}); the region was saved without one`,
    level: 'warning',
    extra: { ...outcome, mapboxId, regionId: originalDoc?.id },
    logger: req.payload.logger,
  })
  return data
}
