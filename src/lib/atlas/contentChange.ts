import type {
  CollectionBeforeChangeHook,
  CollectionSlug,
  DateField,
  FlattenedField,
  PayloadRequest,
  SelectType,
} from 'payload'

import { isDeepStrictEqual } from 'node:util'

import { hasDraftsEnabled } from 'payload/shared'

import { isRecord } from '@/lib/utilities/isRecord'
import { isEmptyRow, translationRowsOf } from '@/plugins/translatableFields'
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

const isVirtual = (field?: FlattenedField) => !!field && 'virtual' in field && !!field.virtual

/**
 * A value of `field` as a page reads it, for comparing two. A date is its instant, an empty value is
 * `null`, and what makes no difference is left out: an empty translation row, a row's `id`, which a
 * rewrite may regenerate, and a computed member (`schedule.upcomingDates`, read from now).
 */
function asRead(value: unknown, field?: FlattenedField): unknown {
  if (value === undefined || value === null || value === '') return null
  if (field?.type === 'date') return new Date(value as string).getTime()
  if (Array.isArray(value)) {
    return value.filter((row) => !isEmptyRow(row)).map((row) => asRead(row, field))
  }
  if (!isRecord(value)) return value
  const members = field && 'flattenedFields' in field ? field.flattenedFields : []
  const read: Record<string, unknown> = {}
  for (const key of Object.keys(value)) {
    const member = members.find(({ name }) => name === key)
    const item = key === 'id' || isVirtual(member) ? null : asRead(value[key], member)
    if (item !== null) read[key] = item
  }
  return read
}

/**
 * `beforeChange` for a document with a public atlas page: date it now when the save changes a field
 * of `page`.
 *
 * ⚠ **Only a save that leaves the page published can move the date**, and it is compared with the
 * **live** row: `originalDoc` is the latest version, which may be a pending draft.
 */
export const stampContentChange =
  (page: Record<string, boolean | SelectType>): CollectionBeforeChangeHook =>
  async ({ collection, data, operation, originalDoc, req }) => {
    const changesPage = async (): Promise<boolean> => {
      const drafts = hasDraftsEnabled(collection)
      if (drafts && data._status !== 'published') return false
      if (operation === 'create') return true
      // The columns behind `page`: a translated field's are its rows.
      const fields = collection.flattenedFields.filter(
        (field) => page[translationRowsOf(field) ?? field.name] && !isVirtual(field),
      )
      const live: Record<string, unknown> =
        drafts && originalDoc._status !== 'published'
          ? await readLiveRow(
              req,
              collection.slug,
              originalDoc.id,
              Object.fromEntries(fields.map(({ name }) => [name, true])),
            )
          : originalDoc
      const shown = (doc: Record<string, unknown>) =>
        fields.map((field) => asRead(doc[field.name], field))
      return !isDeepStrictEqual(shown(data), shown(live))
    }
    // `undefined` leaves the stored date alone. `data` carries the one read when this save began,
    // which another write may have moved since.
    return {
      ...data,
      contentChangedAt: (await changesPage()) ? new Date().toISOString() : undefined,
    }
  }
