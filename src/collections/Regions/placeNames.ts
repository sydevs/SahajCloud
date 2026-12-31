import type { PayloadRequest } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'

import { stampRegions } from '@/lib/atlas/stampRegionDates'
import { session } from '@/lib/atomicWrites/session'
import { baseLanguage, DEFAULT_LOCALE, LOCALE_CODES } from '@/lib/locales'
import { lookupMapboxPlace, type PlaceOutcome } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { memoizeOnRequest, peekOnRequest } from '@/lib/utilities/requestMemo'
import type { Region } from '@/payload-types'
import { quotedDbSchema } from '@/plugins/usage'

const placeKey = (mapboxId: string) => `regionPlace:${mapboxId}`

/**
 * The one Mapbox lookup a save makes for a region's place: `fillRegionPoint` reads its point,
 * and `nameRegion` its names, from the same answer.
 */
export function lookupRegionPlace(req: PayloadRequest, mapboxId: string): Promise<PlaceOutcome> {
  return memoizeOnRequest(req, placeKey(mapboxId), () => lookupMapboxPlace(mapboxId))
}

/** Whether this request already found the place, asking Mapbox nothing itself. */
export async function placeFound(req: PayloadRequest, mapboxId: string): Promise<boolean> {
  const asked = peekOnRequest<PlaceOutcome>(req, placeKey(mapboxId))
  return (await asked?.catch(() => null))?.status === 'found'
}

/**
 * Whether Mapbox names a region: a venue's name is a person's, and a manual place has no
 * Mapbox names.
 */
export function namedFromMapbox(region: Pick<Region, 'level' | 'mapboxId'>): boolean {
  return region.level !== 'venue' && !isManualMapboxId(region.mapboxId)
}

/**
 * Write a region's `name`: Mapbox's name for its place in each locale's language, and no row
 * where it has none, which a read falls back from to English. English is the `label` where
 * Mapbox gives none — a venue, a manual place, or a place Mapbox does not answer for.
 * Answers whether the English name changed, which the class labels titled from it read. Any new or
 * dropped name dates the region's page (#1427).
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
  const names: Record<string, string> = { ...found, en: found.en ?? region.label }
  const named = LOCALE_CODES.filter((code) => names[baseLanguage(code)])

  const table = sql.raw(`${quotedDbSchema(req.payload)}."regions_locales"`)
  const locales = sql.raw(`${quotedDbSchema(req.payload)}."_locales"`)
  const executor = await session(req.payload, req)
  const result = await executor.execute(sql`
    WITH "unnamed" AS (
      DELETE FROM ${table}
      WHERE "_parent_id" = ${region.id}
        AND "_locale"::text NOT IN (${sql.join(
          named.map((code) => sql`${code}`),
          sql`, `,
        )})
      RETURNING "_locale"
    ), "named" AS (
      INSERT INTO ${table} ("name", "_locale", "_parent_id")
      SELECT v."name", v."locale"::${locales}, ${region.id}::integer
      FROM (VALUES ${sql.join(
        named.map((code) => sql`(${code}, ${names[baseLanguage(code)]}::varchar)`),
        sql`, `,
      )}) AS v("locale", "name")
      ON CONFLICT ("_locale", "_parent_id") DO UPDATE SET "name" = excluded."name"
        WHERE ${table}."name" IS DISTINCT FROM excluded."name"
      RETURNING "_locale"
    )
    SELECT "_locale" FROM "unnamed" UNION ALL SELECT "_locale" FROM "named"
  `)
  const rows = (result as { rows?: { _locale: string }[] }).rows ?? []
  if (rows.length > 0) await stampRegions(req, [region.id])
  return rows.some((row) => row._locale === DEFAULT_LOCALE)
}
