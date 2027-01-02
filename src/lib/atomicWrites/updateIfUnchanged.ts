import type { CollectionSlug, Payload, PayloadRequest, RequestContext, Where } from 'payload'

/**
 * Update one row only while it still holds the values its caller read.
 *
 * A background writer reads a row, does slow work — sends an email, renders a page — and
 * writes afterwards. `expect` is what it assumed, ANDed with the row's id into the `where`
 * of a single `payload.update`, so the row is re-selected at write time and a decision taken
 * in that window stands instead of being overwritten.
 */
export async function updateIfUnchanged(args: {
  payload: Payload
  collection: CollectionSlug
  id: number | string
  /**
   * What the caller read, as a `Where` over this one row. Absent, the id is the whole `where`:
   * the caller wants this form's reads and writes, and guards nothing.
   */
  expect?: Where
  data: Record<string, unknown>
  context?: RequestContext
  depth?: number
  overrideAccess?: boolean
  req?: PayloadRequest
  /** Payload's flag for a write that must not re-validate stored data. */
  unpublishAllLocales?: boolean
  /** `all` takes each localized field in `data` as a locale-keyed object. */
  locale?: 'all'
}): Promise<boolean> {
  const { payload, collection, id, expect, ...update } = args

  // ⚠ **`payload.update`, not the atomic `payload.db.updateOne`.** That form writes the main
  // table alone, and every caller needs what the operation carries: the `afterChange` hook
  // keeping an event's capacity flag in step when a registration's delivery fails, and the
  // version row an unpublish writes. Its own select-then-update stays open for milliseconds.

  // `as never`: `collection` is the whole slug union here, so Payload cannot
  // narrow `data` to one collection's shape. Each caller passes its own fields.
  const { docs, errors } = (await payload.update({
    ...update,
    collection,
    where: expect ? { and: [{ id: { equals: id } }, expect] } : { id: { equals: id } },
  } as never)) as { docs: unknown[]; errors: { message: string }[] }

  // A lost race is reported, never thrown: the caller has already done its outside work and
  // the other writer's value is the newer one. A write that genuinely failed is still raised
  // — the bulk form collects a per-document error rather than throwing it, so an unraised
  // one would be swallowed here.
  if (errors.length > 0) throw new Error(errors[0].message)
  if (docs.length > 0) return true

  payload.logger.info({
    msg: 'updateIfUnchanged: no row matched at write time; leaving it',
    collection,
    id,
  })
  return false
}
