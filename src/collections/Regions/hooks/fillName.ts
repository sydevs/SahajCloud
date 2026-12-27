import type { CollectionAfterChangeHook, PayloadRequest } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'

import { session } from '@/lib/atomicWrites/session'
import { runQueueSoon } from '@/lib/jobs/runQueueSoon'
import { baseLanguage, LOCALES } from '@/lib/locales'
import { lookupMapboxPlace, type PlaceOutcome } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { Region } from '@/payload-types'
import { quotedDbSchema } from '@/plugins/usage'

/**
 * afterChange: fill `name`, what visitors see, on a create, a new place, a level change into or
 * out of venue, or a new `label` where Mapbox names nothing (`nameRegion`). Any of those queues
 * `refreshEventLabels`, since a class auto-titled from the region keeps a stored label.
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
  // Any other change leaves the names alone, so a save while Mapbox is down cannot clear them.
  const placeChanged = data.mapboxId !== undefined && data.mapboxId !== previousDoc?.mapboxId
  const venueChanged =
    operation === 'update' && namedFromMapbox(previousDoc) !== namedFromMapbox(region)
  const labelChanged = previousDoc?.label !== region.label && !namedFromMapbox(region)
  const renames = operation === 'create' || placeChanged || venueChanged || labelChanged
  if (renames) await nameRegion({ req, region })

  if (operation !== 'update' || req.context?.fixture) return doc
  if (!renames && previousDoc?.label === region.label) return doc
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

/**
 * The one Mapbox lookup a save makes for a region's place: `fillRegionPoint` reads its point,
 * and `nameRegion` its names, from the same answer.
 */
export function lookupRegionPlace(req: PayloadRequest, mapboxId: string): Promise<PlaceOutcome> {
  return memoizeOnRequest(req, `regionPlace:${mapboxId}`, () => lookupMapboxPlace(mapboxId))
}

/**
 * Whether Mapbox names a region: a venue's name is a person's, and a manual place has no
 * Mapbox names.
 */
export function namedFromMapbox(region: Pick<Region, 'level' | 'mapboxId'>): boolean {
  return region.level !== 'venue' && !isManualMapboxId(region.mapboxId)
}

/**
 * Write a region's `name` in every locale: Mapbox's name for its place in that locale's language,
 * else null, which a read falls back from to English. English is the `label` where Mapbox gives
 * none — a venue, a manual place, or a place Mapbox does not answer for. Answers whether Mapbox
 * named it, so the backfill can retry one it did not.
 *
 * ⚠ **Written in SQL, beneath the collection's hooks and the adapter's own write.** A localized
 * field sends the adapter down its full write, which rewrites every array the data leaves out as
 * empty — the region's breadcrumbs, and with them its path and every descendant list.
 */
export async function nameRegion(args: {
  req: PayloadRequest
  region: Pick<Region, 'id' | 'label' | 'level' | 'mapboxId'>
}): Promise<boolean> {
  const { req, region } = args
  const answer = namedFromMapbox(region) ? await lookupRegionPlace(req, region.mapboxId) : null
  const found = answer?.status === 'found' ? answer.names : {}
  const names: Record<string, string | undefined> = { ...found, en: found.en ?? region.label }

  const schema = quotedDbSchema(req.payload)
  const executor = await session(req.payload, req)
  await executor.execute(sql`
    INSERT INTO ${sql.raw(`${schema}."regions_locales"`)} ("name", "_locale", "_parent_id")
    SELECT v."name", v."locale"::${sql.raw(`${schema}."_locales"`)}, ${region.id}::integer
    FROM (VALUES ${sql.join(
      LOCALES.map(({ code }) => sql`(${code}, ${names[baseLanguage(code)] ?? null}::varchar)`),
      sql`, `,
    )}) AS v("locale", "name")
    ON CONFLICT ("_locale", "_parent_id") DO UPDATE SET "name" = excluded."name"
  `)

  return Object.keys(found).length > 0
}
