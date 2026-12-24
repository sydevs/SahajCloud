import type { PayloadRequest } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'

import { session } from '@/lib/atomicWrites/session'
import { baseLanguage, LOCALES } from '@/lib/locales'
import { lookupMapboxPlace, type PlaceOutcome } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { Region } from '@/payload-types'
import { quotedDbSchema } from '@/plugins/usage'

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
 * Write a region's `placeName` in every locale: Mapbox's name for its place in that locale's
 * language, else null, which a read falls back from to English and then to `name`. A venue, a
 * manual place and a place Mapbox does not answer for are nulled everywhere: `unanswered` where
 * Mapbox did not answer, so the backfill can retry it.
 *
 * ⚠ **Written in SQL, beneath the collection's hooks and the adapter's own write.** A localized
 * field sends the adapter down its full write, which rewrites every array the data leaves out as
 * empty — the region's breadcrumbs, and with them its path and every descendant list.
 */
export async function nameRegion(args: {
  req: PayloadRequest
  region: Pick<Region, 'id' | 'level' | 'mapboxId'>
}): Promise<'named' | 'unnamed' | 'unanswered'> {
  const { req, region } = args
  const answer = namedFromMapbox(region) ? await lookupRegionPlace(req, region.mapboxId) : null
  const found = answer?.status === 'found' ? answer.names : {}

  const schema = quotedDbSchema(req.payload)
  const executor = await session(req.payload, req)
  // The bump is the sitemap's: a region's `updatedAt` is its pages' `lastmod`.
  await executor.execute(sql`
    WITH region AS (
      UPDATE ${sql.raw(`${schema}."regions"`)} SET "updated_at" = now()
      WHERE "id" = ${region.id}
      RETURNING "id"
    )
    INSERT INTO ${sql.raw(`${schema}."regions_locales"`)} ("place_name", "_locale", "_parent_id")
    SELECT v."name", v."locale"::${sql.raw(`${schema}."_locales"`)}, region."id"
    FROM region, (VALUES ${sql.join(
      LOCALES.map(({ code }) => sql`(${code}, ${found[baseLanguage(code)] ?? null}::varchar)`),
      sql`, `,
    )}) AS v("locale", "name")
    ON CONFLICT ("_locale", "_parent_id") DO UPDATE SET "place_name" = excluded."place_name"
  `)

  if (Object.keys(found).length > 0) return 'named'
  return answer?.status === 'unavailable' || answer?.status === 'unconfigured'
    ? 'unanswered'
    : 'unnamed'
}
