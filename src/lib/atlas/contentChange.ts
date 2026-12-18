import type { CollectionBeforeChangeHook, DateField, FlattenedField, SelectType } from 'payload'

import { isRecord } from '@/lib/utilities/isRecord'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { isEmptyRichText } from '@/plugins/translatableFields/resolve'

/**
 * When an atlas page last changed in a way a visitor can see (#1427) — the `lastmod` of
 * `GET /api/atlas/sitemap`, where `updatedAt` would move on any write: a verification, a reminder,
 * a quality count, a label refresh, a script's rewrite.
 *
 * Stored on the document and written by `stampContentChange` alone — and, for a region, by a class
 * joining or leaving its list (`Events/hooks/stampRegions.ts`), which also says what the date does
 * not follow: a class ending by the clock, and a rename's effect on what lies beneath it. A row with none has had no
 * change recorded, and its sitemap row carries no `lastmod`: copying `updatedAt` across would
 * publish the wrong dates once more.
 */
export const contentChangedAtField: DateField = {
  name: 'contentChangedAt',
  type: 'date',
  admin: { hidden: true, readOnly: true },
}

/** A translation row with nothing in it: a manager's read pads one per language offered. */
const isEmptyRow = (row: unknown): boolean => {
  if (!isRecord(row) || !('language' in row)) return false
  const value = row.value
  if (value === undefined || value === null) return true
  return typeof value === 'string' ? value.trim() === '' : isEmptyRichText(value)
}

/**
 * A value as a comparison sees it, by its field's type: no `undefined`, a date as its instant
 * (`…T10:00:00Z` and `….000+00:00` are one), a number as a number (`'4'` is 4).
 */
function plain(value: unknown, field: FlattenedField | undefined): unknown {
  if (value === undefined || value === '') return null
  if (value instanceof Date) return value.getTime()
  if (field?.type === 'date' && (typeof value === 'string' || typeof value === 'number')) {
    const time = new Date(value).getTime()
    return Number.isNaN(time) ? value : time
  }
  if (field?.type === 'number' && typeof value === 'string' && value.trim() !== '') {
    const number = Number(value)
    return Number.isNaN(number) ? value : number
  }
  return value
}

const fieldNamed = (fields: readonly FlattenedField[] | undefined, name: string) =>
  fields?.find((field) => field.name === name)

const fieldsOf = (field: FlattenedField | undefined): readonly FlattenedField[] | undefined =>
  field && 'flattenedFields' in field ? field.flattenedFields : undefined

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
    // A populated relation and its bare id are one value.
    if (typeof next.id === 'number')
      return next.id !== (isRecord(previous) ? previous.id : previous)
    if (!isRecord(previous)) return true
    const fields = fieldsOf(field)
    const keys = partial
      ? Object.keys(next)
      : [...new Set([...Object.keys(next), ...Object.keys(previous)])]
    return keys.some(
      (key) => key !== 'id' && differs(next[key], previous[key], fieldNamed(fields, key), partial),
    )
  }
  if (isRecord(previous) && typeof previous.id === 'number') return next !== previous.id
  return next !== previous
}

/** Whether `data` writes a language's rows anywhere — the copy a client's read withholds. */
const writesRows = (data: unknown): boolean =>
  isRecord(data) &&
  Object.entries(data).some(([key, value]) => key.endsWith('Translations') || writesRows(value))

/**
 * `beforeChange` for a document with a public atlas page: stamp `contentChangedAt` when the save
 * changes a field of `page`, or publishes the page. `page` is the list `GET /api/atlas/seo` reads
 * the page from (`@/lib/atlas/pageFields`), so a field added to a page is dated with it.
 *
 * A class's copy is stored as rows per language (`titleTranslations` and its siblings), so those
 * are compared as well as the one-language value a read answers.
 *
 * ⚠ **Only a published page has a date.** A draft save leaves it alone. The page is compared with
 * the **published** row, never with `originalDoc`: with drafts on, Payload hands the hook the
 * latest *version*, which is the pending draft, and a client's read of it has the language rows
 * withheld. The row is read only when one of those two holds. A document not yet published
 * stamps on publishing. A fixture load stamps nothing and keeps the value an entry names
 * (`src/fixture`).
 */
export const stampContentChange =
  (page: SelectType): CollectionBeforeChangeHook =>
  async ({ collection, data, operation, originalDoc, req }) => {
    if (req.context.fixture) return data

    const drafts = Boolean(collection.versions && collection.versions.drafts)
    const status = data._status ?? originalDoc?._status ?? (drafts ? 'draft' : 'published')
    const isCreate = operation === 'create' || !originalDoc

    let published: Record<string, unknown> | undefined = isCreate ? undefined : originalDoc
    if (!isCreate && status === 'published') {
      const pendingDraft = drafts && originalDoc._status !== 'published'
      const rowsWithheld = req.user?.collection !== 'managers' && writesRows(data)
      if (pendingDraft || rowsWithheld) {
        // No user, so nothing is withheld; the row itself, not the latest version.
        published = (await req.payload.findByID({
          collection: collection.slug,
          id: originalDoc.id,
          depth: 0,
          draft: false,
          trash: true,
          overrideAccess: true,
          req: { ...localeIsolatedReq(req), user: null } as typeof req,
        })) as unknown as Record<string, unknown>
      }
    }

    // A computed field (`webPath`, a title) is not stored: its rows or its inputs are compared.
    const compare = (next: Record<string, unknown>) =>
      Object.keys(page).some((key) =>
        [key, `${key}Translations`].some((name) => {
          const field = fieldNamed(collection.flattenedFields, name)
          return (
            name in next &&
            !(field && 'virtual' in field && field.virtual) &&
            differs(next[name], published![name], field)
          )
        }),
      )

    const changed =
      status === 'published' &&
      (!published ||
        (drafts && published._status !== 'published') ||
        compare(data) ||
        // What the pending draft holds goes live with this publish.
        (published !== originalDoc && compare(originalDoc)))

    // Never the caller's: a form sends back the value it read.
    return {
      ...data,
      contentChangedAt: changed
        ? new Date().toISOString()
        : (published?.contentChangedAt ?? originalDoc?.contentChangedAt ?? null),
    }
  }
