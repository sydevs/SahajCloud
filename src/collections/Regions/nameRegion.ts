import type { PayloadRequest } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'

import { session } from '@/lib/atomicWrites/session'
import type { LocaleCode } from '@/lib/locales'
import { lookupMapboxPlace, type PlaceOutcome } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { Region } from '@/payload-types'
import { quotedDbSchema } from '@/plugins/usage'

import { regionNames } from './regionNames'

/**
 * The one Mapbox lookup a save makes for a region's place: `fillRegionPoint` reads its point,
 * and `nameRegion` its names, from the same answer.
 */
export function lookupRegionPlace(req: PayloadRequest, mapboxId: string): Promise<PlaceOutcome> {
  return memoizeOnRequest(req, `regionPlace:${mapboxId}`, () => lookupMapboxPlace(mapboxId))
}

/**
 * Name a region in every locale (`regionNames`), from Mapbox's names for its place. A venue's
 * name is a person's, and a manual place has no Mapbox names, so both are copied into every
 * locale — as is every name where Mapbox did not answer, which answers `unanswered`.
 *
 * ⚠ **Written in SQL, beneath the collection's hooks and the adapter's own write.** A localized
 * field sends the adapter down its full write, which rewrites every array the data leaves out as
 * empty — the region's breadcrumbs, and with them its path and every descendant list. And not
 * `payload.update`: a `locale: 'all'` write hands nested-docs a locale-keyed name as a breadcrumb
 * label, and re-saves the whole subtree.
 */
export async function nameRegion(args: {
  req: PayloadRequest
  region: Pick<Region, 'id' | 'level' | 'mapboxId'>
  /** The locale `source` was written in. */
  sourceLocale: LocaleCode
  source: string
}): Promise<'localized' | 'copied' | 'unanswered'> {
  const { req, region, sourceLocale, source } = args
  const looked = region.level !== 'venue' && !isManualMapboxId(region.mapboxId)
  const answer = looked ? await lookupRegionPlace(req, region.mapboxId) : null
  const found = answer?.status === 'found' ? answer.names : undefined
  const names = regionNames({ sourceLocale, source, found })

  const schema = quotedDbSchema(req.payload)
  const executor = await session(req.payload, req)
  // The bump is the sitemap's: a region's `updatedAt` is its pages' `lastmod`.
  await executor.execute(sql`
    WITH region AS (
      UPDATE ${sql.raw(`${schema}."regions"`)} SET "updated_at" = now()
      WHERE "id" = ${region.id}
      RETURNING "id"
    )
    INSERT INTO ${sql.raw(`${schema}."regions_locales"`)} ("name", "_locale", "_parent_id")
    SELECT v."name", v."locale"::${sql.raw(`${schema}."_locales"`)}, region."id"
    FROM region, (VALUES ${sql.join(
      Object.entries(names).map(([locale, name]) => sql`(${locale}, ${name})`),
      sql`, `,
    )}) AS v("locale", "name")
    ON CONFLICT ("_locale", "_parent_id") DO UPDATE SET "name" = excluded."name"
  `)

  if (found) return 'localized'
  return answer?.status === 'unavailable' || answer?.status === 'unconfigured'
    ? 'unanswered'
    : 'copied'
}

/**
 * Carry a rename to every other locale still holding the old name: a copy, or a name that read
 * the same. A locale with a name of its own keeps it.
 */
export async function renameRegion(args: {
  req: PayloadRequest
  id: number
  /** The locale the rename was written in, which already holds `to`. */
  locale: LocaleCode
  from: string
  to: string
}): Promise<void> {
  const { req, id, locale, from, to } = args
  const schema = quotedDbSchema(req.payload)
  const executor = await session(req.payload, req)
  await executor.execute(sql`
    UPDATE ${sql.raw(`${schema}."regions_locales"`)} SET "name" = ${to}
    WHERE "_parent_id" = ${id} AND "name" = ${from}
      AND "_locale" <> ${locale}::${sql.raw(`${schema}."_locales"`)}
  `)
}
