import type { PayloadRequest } from 'payload'

import type { MapPageRecord } from '@/lib/clients/verification'
import { getPgPool, quotedDbSchema } from '@/plugins/usage'

/**
 * ⚠ **One key per write, and only while that key still holds the state the fold was computed
 * from.** Every page lives in one namespace, so a whole-namespace write would make a Check on the
 * atlas address and the same night's run over the other languages discard each other for no reason.
 * `IS NOT DISTINCT FROM` makes a page no check has loaded (`->` answers SQL NULL) a condition.
 *
 * ⚠ **`||` over `jsonb_build_object` leaves the sibling namespaces alone**, where writing
 * `system_meta` whole would discard whatever `POST /api/clients/report` landed meanwhile.
 */
const updateSql = (quotedSchema: string) => `
  UPDATE ${quotedSchema}.clients
  SET system_meta = coalesce(system_meta, '{}'::jsonb) || jsonb_build_object(
        'pages', jsonb_set(coalesce(system_meta -> 'pages', '{}'::jsonb), ARRAY[$1], $2::jsonb, true)
      ),
      canonical_next_verify_at = coalesce($3, canonical_next_verify_at),
      canonical_owned = CASE WHEN $4::boolean THEN false ELSE canonical_owned END
  WHERE id = $5
    AND coalesce(system_meta -> 'pages', '{}'::jsonb) -> $1 IS NOT DISTINCT FROM $6::jsonb
`

/**
 * Store one verification pass's outcome for **one map page**, for the nightly job and for a press
 * of Check alike (#1055, #1396). Two writers only ever contend over the same page, and a lost race
 * there is reported, never retried: the other writer looked at that page later.
 *
 * ⚠ **Raw SQL on the pool, not `payload.update`.** The usage plugin increments
 * `usage_daily_requests` on these same rows on its own connection, and holding one inside a request
 * transaction is what deadlocked `POST /api/clients/report` (fixed in 1554fcb1). It skips the
 * column's JSON Schema validator, which is safe because the value is `nextVerificationState`'s own
 * output and no caller-supplied shape reaches it.
 */
export async function persistMapPage(args: {
  req: PayloadRequest
  clientId: number
  /** The page's `origin + pathname` key — what `systemMeta.pages` stores it under. */
  key: string
  /** The stored record this outcome was folded from. */
  expect: MapPageRecord | null | undefined
  record: MapPageRecord
  /**
   * The service's watermark, which only the atlas address's own pass moves. The
   * other pages ride that one schedule.
   */
  nextVerifyAt?: string | null
  /** Switch canonical ownership off. The job's ladder decides it; a press never does. */
  disable: boolean
}): Promise<boolean> {
  const { req, clientId, key, expect, record, nextVerifyAt = null, disable } = args

  const pool = getPgPool(req)
  if (!pool) throw new Error('persistMapPage: Postgres pool unavailable')

  const { rowCount } = await pool.query(updateSql(quotedDbSchema(req)), [
    key,
    JSON.stringify(record),
    nextVerifyAt,
    disable,
    clientId,
    expect == null ? null : JSON.stringify(expect),
  ])
  return rowCount === 1
}

/**
 * Drop the records of pages a pass no longer has any reason to keep — a page taken off the site
 * stops being reported, and its record would otherwise outlive it.
 *
 * ⚠ **`stale` must never name the atlas address**, whose record is the one ownership, routing and
 * the search checks are read from. The caller builds the list from the keys its own read returned,
 * minus that page and the candidates it just checked.
 *
 * `jsonb - text[]` deletes keys only, so a Check landing meanwhile keeps every other page — the
 * same reason `forget-page` writes this shape.
 */
export async function pruneMapPages(args: {
  req: PayloadRequest
  clientId: number
  stale: readonly string[]
}): Promise<void> {
  const { req, clientId, stale } = args
  if (stale.length === 0) return

  const pool = getPgPool(req)
  if (!pool) throw new Error('pruneMapPages: Postgres pool unavailable')
  await pool.query(
    `UPDATE ${quotedDbSchema(req)}.clients
     SET system_meta = coalesce(system_meta, '{}'::jsonb) || jsonb_build_object(
           'pages', coalesce(system_meta -> 'pages', '{}'::jsonb) - $1::text[]
         )
     WHERE id = $2`,
    [[...stale], clientId],
  )
}
