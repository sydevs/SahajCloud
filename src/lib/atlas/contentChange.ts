import type {
  CollectionBeforeChangeHook,
  CollectionSlug,
  DateField,
  FlattenedField,
  PayloadRequest,
  SelectType,
} from 'payload'

import { hasDraftsEnabled } from 'payload/shared'

import { isRecord } from '@/lib/utilities/isRecord'
import { isEmptyRow, ROWS_SUFFIX } from '@/plugins/translatableFields/resolve'
import { asSystemReq } from '@/plugins/usage/hooks'

/**
 * When an atlas page last changed in a way a visitor can see (#1427) — the `lastmod` of
 * `GET /api/atlas/sitemap`, where `updatedAt` would move on any write: a verification, a reminder,
 * a quality count, a label refresh, a script's rewrite.
 *
 * Written by `stampContentChange`, and beneath the hooks by `stampRegions`. Empty means no visible
 * change is recorded, and the sitemap reads the row's `createdAt` instead.
 */
export const contentChangedAtField = (): DateField => ({
  // A fresh object per call: Payload's sanitizer mutates it, so collections cannot share one.
  name: 'contentChangedAt',
  type: 'date',
  // ⚠ `admin.readOnly` locks the form only. Only hooks write this, so the API is locked too.
  access: { create: () => false, update: () => false },
  admin: { hidden: true, readOnly: true },
})

/**
 * The main row of `id`, which a visitor's page is built from, trashed or unpublished included. A
 * hook's `originalDoc` is the latest *version*, which may be a pending draft. Read as the system,
 * so no language row is withheld.
 */
export async function readLiveRow(
  req: PayloadRequest,
  collection: CollectionSlug,
  id: number | string,
  select: SelectType,
): Promise<Record<string, unknown>> {
  const row = await req.payload.findByID({
    collection,
    id,
    depth: 0,
    draft: false,
    trash: true,
    overrideAccess: true,
    select,
    req: asSystemReq(req),
  })
  return row as unknown as Record<string, unknown>
}

/**
 * A value as a comparison sees it: no `undefined`, and a date as its instant (`…T10:00:00Z` and
 * `….000+00:00` are one). Payload has already turned a numeric string into a number and a populated
 * relation into its id before a `beforeChange` hook runs, and reads at depth 0.
 */
function plain(value: unknown, field: FlattenedField | undefined): unknown {
  if (value === undefined || value === '') return null
  if (
    field?.type === 'date' &&
    (typeof value === 'string' || typeof value === 'number' || value instanceof Date)
  ) {
    const time = new Date(value).getTime()
    return Number.isNaN(time) ? value : time
  }
  return value
}

const fieldNamed = (fields: readonly FlattenedField[] | undefined, name: string) =>
  fields?.find((field) => field.name === name)

/**
 * Whether `next` leaves `previous` as it finds it. An object is **partial** — a write names only
 * the keys it sets, so a missing key is not a removal — except in an array, whose rows are the whole
 * value, ignoring the row `id` a rewrite may regenerate and any empty translation row.
 * `field` is `next`'s own field, so a value is compared as its type, not as its spelling.
 */
function differs(
  next: unknown,
  previous: unknown,
  field?: FlattenedField,
  partial = true,
): boolean {
  next = plain(next, field)
  previous = plain(previous, field)
  if (Array.isArray(next)) {
    if (!Array.isArray(previous)) return true
    const rows = next.filter((row) => !isEmptyRow(row))
    const before = previous.filter((row) => !isEmptyRow(row))
    if (before.length !== rows.length) return true
    return rows.some((row, index) => differs(row, before[index], field, false))
  }
  if (isRecord(next)) {
    if (!isRecord(previous)) return true
    const fields = field && 'flattenedFields' in field ? field.flattenedFields : undefined
    const keys = partial
      ? Object.keys(next)
      : [...new Set([...Object.keys(next), ...Object.keys(previous)])]
    return keys.some((key) => {
      const member = fieldNamed(fields, key)
      // A computed member (`schedule.upcomingDates`, read from now) is no stored change.
      if (key === 'id' || (member && 'virtual' in member && member.virtual)) return false
      return differs(next[key], previous[key], member, partial)
    })
  }
  return next !== previous
}

/**
 * `beforeChange` for a document with a public atlas page: stamp `contentChangedAt` when the save
 * changes a field of `page` (`@/lib/atlas/pageFields`) or brings the page into public view. A
 * class's copy is stored as rows per language (`titleTranslations`), so those are compared too.
 *
 * ⚠ **Only a save that leaves the page published can move the date**, and it is compared with the
 * **live** row: `originalDoc` is the latest version, which may be a pending draft.
 */
export const stampContentChange =
  (page: SelectType): CollectionBeforeChangeHook =>
  async ({ collection, data, operation, originalDoc, req }) => {
    // A load records no change of its own: an entry's date stands.
    if (req.context.fixture) return data
    // Never the caller's value: a form sends back the one it read.
    const stamp = (contentChangedAt: unknown) => ({ ...data, contentChangedAt })
    const drafts = hasDraftsEnabled(collection)
    if (drafts && data._status !== 'published') return stamp(originalDoc?.contentChangedAt ?? null)

    const appeared = data.publicStatus === 'public' && originalDoc?.publicStatus !== 'public'
    if (operation === 'create' || appeared) return stamp(new Date().toISOString())

    // The stored fields a page shows: a computed one (`webPath`, a title) is read from its rows.
    const watched = Object.keys(page)
      .flatMap((key) => [key, `${key}${ROWS_SUFFIX}`])
      .flatMap((name) => fieldNamed(collection.flattenedFields, name) ?? [])
      .filter((field) => !('virtual' in field && field.virtual))

    const row: Record<string, unknown> =
      drafts && originalDoc._status !== 'published'
        ? await readLiveRow(req, collection.slug, originalDoc.id, {
            ...Object.fromEntries(watched.map((field) => [field.name, true])),
            contentChangedAt: true,
          })
        : originalDoc

    // `data` is the whole document, the stored one with this write laid over it, so a draft's
    // edits are in it when the publish names only `_status`.
    const changed = watched.some(
      (field) => field.name in data && differs(data[field.name], row[field.name], field),
    )
    return stamp(changed ? new Date().toISOString() : (row.contentChangedAt ?? null))
  }
