import type { CollectionBeforeChangeHook, DateField, SelectType } from 'payload'

import { isRecord } from '@/lib/utilities/isRecord'

/**
 * When an atlas page last changed in a way a visitor can see (#1427) — the `lastmod` of
 * `GET /api/atlas/sitemap`, where `updatedAt` would move on any write: a verification, a reminder,
 * a quality count, a label refresh, a script's rewrite.
 *
 * Stored on the document and written by `stampContentChange` alone. A row with none has had no
 * change recorded, and its sitemap row carries no `lastmod`: copying `updatedAt` across would
 * publish the wrong dates once more.
 */
export const contentChangedAtField: DateField = {
  name: 'contentChangedAt',
  type: 'date',
  admin: { hidden: true, readOnly: true },
}

/** A value as a comparison sees it: no `undefined`, dates as instants, relations as their id. */
function plain(value: unknown): unknown {
  if (value === undefined || value === '') return null
  if (value instanceof Date) return value.toISOString()
  return value
}

/**
 * Whether `next` leaves `previous` as it finds it. An object is **partial** — a write names only
 * the keys it sets, so a missing key is not a removal — except in an array, whose rows are the whole
 * value, ignoring the row `id` a rewrite may regenerate.
 */
function differs(next: unknown, previous: unknown, partial = true): boolean {
  next = plain(next)
  previous = plain(previous)
  if (Array.isArray(next)) {
    if (!Array.isArray(previous) || previous.length !== next.length) return true
    return next.some((row, index) => differs(row, previous[index], false))
  }
  if (isRecord(next)) {
    // A populated relation and its bare id are one value.
    if (typeof next.id === 'number')
      return next.id !== (isRecord(previous) ? previous.id : previous)
    if (!isRecord(previous)) return true
    const keys = partial
      ? Object.keys(next)
      : [...new Set([...Object.keys(next), ...Object.keys(previous)])]
    return keys.some((key) => key !== 'id' && differs(next[key], previous[key], partial))
  }
  if (isRecord(previous) && typeof previous.id === 'number') return next !== previous.id
  return next !== previous
}

/**
 * `beforeChange` for a document with a public atlas page: stamp `contentChangedAt` when the save
 * changes a field of `page`, or publishes the page. `page` is the list `GET /api/atlas/seo` reads
 * the page from (`@/lib/atlas/pageFields`), so a field added to a page is dated with it.
 *
 * A class's copy is stored as rows per language (`titleTranslations` and its siblings), so those
 * are compared as well as the one-language value a read answers.
 *
 * ⚠ **Only a published page has a date.** A draft save leaves it alone, and publishing a document
 * that was not published stamps it, so the edits the draft held are not lost. A fixture load stamps
 * nothing and keeps the value an entry names (`src/fixture`).
 */
export const stampContentChange =
  (page: SelectType): CollectionBeforeChangeHook =>
  ({ collection, data, operation, originalDoc, req }) => {
    if (req.context.fixture) return data

    const drafts = Boolean(collection.versions && collection.versions.drafts)
    const status = data._status ?? originalDoc?._status ?? (drafts ? 'draft' : 'published')
    const previous = operation === 'create' ? undefined : originalDoc

    const changed =
      status === 'published' &&
      (!previous ||
        (drafts && previous._status !== 'published') ||
        Object.keys(page).some((key) =>
          [key, `${key}Translations`].some(
            (name) => name in data && differs(data[name], previous[name]),
          ),
        ))

    // Never the caller's: a form sends back the value it read.
    return {
      ...data,
      contentChangedAt: changed ? new Date().toISOString() : (previous?.contentChangedAt ?? null),
    }
  }
