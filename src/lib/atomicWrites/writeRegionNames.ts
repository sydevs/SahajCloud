import type { Payload, PayloadRequest } from 'payload'

import { sql } from '@payloadcms/db-postgres/drizzle'

import type { LocalizedText } from '@/lib/locales'
import { quotedDbSchema } from '@/plugins/usage'

import { session } from './session'

/**
 * Write a region's name in every locale given, in one statement, while the region still holds
 * `mapboxId` where one is named. Answers whether it landed.
 *
 * ⚠ **SQL, not `payload.db.updateOne`.** A localized field sends the adapter down its full write,
 * which rewrites every array the data leaves out as empty — the region's breadcrumbs, and with
 * them its path and every descendant list. And not `payload.update`: a `locale: 'all'` write
 * hands nested-docs a locale-keyed name as a breadcrumb label, and re-saves the whole subtree.
 */
export async function writeRegionNames(args: {
  payload: Payload
  id: number
  names: LocalizedText
  /** The place the names were looked up for, where something could have moved it since. */
  mapboxId?: string
  /** The request whose transaction the write must join, where there is one. */
  req?: PayloadRequest
}): Promise<boolean> {
  const { payload, id, names, mapboxId, req } = args
  const rows = Object.entries(names).filter(
    (entry): entry is [string, string] => typeof entry[1] === 'string',
  )
  if (rows.length === 0) return false

  const schema = quotedDbSchema(payload)
  const executor = await session(payload, req)
  const result = await executor.execute(sql`
    WITH region AS (
      UPDATE ${sql.raw(`${schema}."regions"`)} SET "updated_at" = now()
      WHERE "id" = ${id} ${mapboxId === undefined ? sql`` : sql`AND "mapbox_id" = ${mapboxId}`}
      RETURNING "id"
    )
    INSERT INTO ${sql.raw(`${schema}."regions_locales"`)} ("name", "_locale", "_parent_id")
    SELECT v."name", v."locale"::${sql.raw(`${schema}."_locales"`)}, region."id"
    FROM region, (VALUES ${sql.join(
      rows.map(([locale, name]) => sql`(${locale}, ${name})`),
      sql`, `,
    )}) AS v("locale", "name")
    ON CONFLICT ("_locale", "_parent_id") DO UPDATE SET "name" = excluded."name"
    RETURNING "_parent_id"
  `)
  const written = Array.isArray(result)
    ? result
    : ((result as { rows?: unknown[] } | null)?.rows ?? [])
  return written.length > 0
}
