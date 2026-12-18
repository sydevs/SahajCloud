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
import {
  isEmptyRichText,
  isEmptyText,
  ROWS_SUFFIX,
  withholdsRows,
} from '@/plugins/translatableFields/resolve'
import { asSystemReq } from '@/plugins/usage/hooks'

/**
 * When an atlas page last changed in a way a visitor can see (#1427) — the `lastmod` of
 * `GET /api/atlas/sitemap`, where `updatedAt` would move on any write: a verification, a reminder,
 * a quality count, a label refresh, a script's rewrite.
 *
 * Written by `stampContentChange`, and for a region also by a class joining or leaving its list
 * (`Events/hooks/stampRegions.ts`) or a region moving beneath it (`Regions/hooks/stampParentsOnMove.ts`).
 * Every published page has one: a draft has none until it is published, and a row older than the
 * column took its `createdAt` (a migration), never `updatedAt`, which would publish the wrong dates
 * once more. A fresh object on each call: Payload's field sanitizer mutates the one it is given,
 * so two collections must not share it.
 */
export const contentChangedAtField = (): DateField => ({
  name: 'contentChangedAt',
  type: 'date',
  admin: { hidden: true, readOnly: true },
})

/**
 * The published row of `id`: what a visitor's page is built from, where `originalDoc` is the latest
 * *version*, a pending draft. Read as the system, so no language row is withheld.
 */
export async function readPublishedRow(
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

/** A translation row with nothing in it: a manager's read pads one per language offered. */
const isEmptyRow = (row: unknown): boolean =>
  isRecord(row) &&
  'language' in row &&
  (typeof row.value === 'string' ? isEmptyText(row.value) : isEmptyRichText(row.value))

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
 * Whether `data` carries a language's rows anywhere — the copy a client's read withholds. Payload
 * gives every field a key on `data`, so it is an array that says the write named them.
 */
const writesRows = (data: unknown): boolean =>
  isRecord(data) &&
  Object.entries(data).some(
    ([key, value]) => (key.endsWith(ROWS_SUFFIX) && Array.isArray(value)) || writesRows(value),
  )

/**
 * `beforeChange` for a document with a public atlas page: stamp `contentChangedAt` when the save
 * changes a field of `page` (`@/lib/atlas/pageFields`, the list `GET /api/atlas/seo` reads the page
 * from, so a field added to a page is dated with it), publishes the page, or restores it from the trash. A class's copy is
 * also stored as rows per language (`titleTranslations` and siblings), so those are compared too.
 *
 * ⚠ **Only a published page has a date.** A draft save leaves it alone, and publishing a page that
 * was not published stamps it. A save is compared with the **published** row where `originalDoc`
 * is not what a visitor sees: a pending draft, or read with the language rows withheld. A save
 * that changes nothing keeps the date, or the row's `createdAt` where it has none, so a published
 * page is never left undated. A fixture load keeps the date an entry names (`src/fixture`).
 */
export const stampContentChange =
  (page: SelectType): CollectionBeforeChangeHook =>
  async ({ collection, data, operation, originalDoc, req }) => {
    const drafts = hasDraftsEnabled(collection)
    // Without drafts there is no status, whatever a body names: only a published page is dated.
    const status = drafts ? (data._status ?? originalDoc?._status ?? 'draft') : 'published'
    const stamp = (contentChangedAt: unknown) => ({ ...data, contentChangedAt })
    // A load records no change of its own: an entry's date stands, and a row naming none is dated
    // from its creation.
    if (req.context.fixture) {
      return stamp(
        data.contentChangedAt ??
          originalDoc?.contentChangedAt ??
          (status === 'published' ? (originalDoc?.createdAt ?? new Date().toISOString()) : null),
      )
    }
    // Never the caller's value: a form sends back the one it read.
    if (status !== 'published') return stamp(originalDoc?.contentChangedAt ?? null)
    if (operation === 'create' || !originalDoc) return stamp(new Date().toISOString())

    // The stored fields a page shows: a computed one (`webPath`, a title) is read from its rows.
    const watched = Object.keys(page)
      .flatMap((key) => [key, `${key}${ROWS_SUFFIX}`])
      .flatMap((name) => fieldNamed(collection.flattenedFields, name) ?? [])
      .filter((field) => !('virtual' in field && field.virtual))

    const pendingDraft = drafts && originalDoc._status !== 'published'
    const row: Record<string, unknown> =
      pendingDraft || (withholdsRows(req) && writesRows(data))
        ? await readPublishedRow(req, collection.slug, originalDoc.id, {
            ...Object.fromEntries(watched.map((field) => [field.name, true])),
            _status: true,
            contentChangedAt: true,
          })
        : originalDoc

    // `data` is the whole document, the stored one with this write laid over it, so a draft's
    // edits are in it when the publish names only `_status`.
    // A restore from the trash puts the page back in front of visitors, as publishing does.
    const restored = Boolean(originalDoc.deletedAt) && !data.deletedAt
    const changed =
      restored ||
      (drafts && row._status !== 'published') ||
      watched.some(
        (field) => field.name in data && differs(data[field.name], row[field.name], field),
      )
    return stamp(
      changed
        ? new Date().toISOString()
        : (row.contentChangedAt ?? originalDoc.createdAt ?? null),
    )
  }
