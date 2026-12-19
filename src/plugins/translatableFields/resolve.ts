import type { PayloadRequest } from 'payload'

import { lexicalToPlainText } from '@/lib/richEditor/lexicalToPlainText'
import { isRecord } from '@/lib/utilities/isRecord'

/** The suffix `translatableFieldsPlugin` gives a translatable field's rows: `title` → `titleTranslations`. */
export const ROWS_SUFFIX = 'Translations'

/** One stored translation of a field. */
export interface TranslationRow<V = unknown> {
  id?: string | null
  language?: string | null
  value?: V | null
}

/** A row's value, and the language it is in. */
export interface PickedTranslation<V = unknown> {
  value: V
  language: string
}

/**
 * Whether a read by this request has the language rows taken out of it: a signed-in caller who is
 * not a manager. A job, with no user, reads them all.
 */
export const withholdsRows = (req: Pick<PayloadRequest, 'user'>): boolean =>
  Boolean(req.user) && req.user?.collection !== 'managers'

/** Whether a text row holds nothing to read. */
export const isEmptyText = (value: unknown) => typeof value !== 'string' || value.trim() === ''

/** Whether a rich-text row holds nothing to read. */
export const isEmptyRichText = (value: unknown) =>
  !isRecord(value) || lexicalToPlainText(value).trim() === ''

/** Whether a row holds nothing to read: a manager's read pads one per language offered. */
export const isEmptyRow = (row: unknown): boolean =>
  isRecord(row) &&
  'language' in row &&
  (typeof row.value === 'string' ? isEmptyText(row.value) : isEmptyRichText(row.value))

/**
 * Whether a document listing `offered` is held in `language`. One listing no
 * language has not said, so it is held in every one.
 */
export const isOfferedIn = (offered: readonly string[] | null | undefined, language: string) =>
  !offered?.length || offered.includes(language)

/**
 * The translation a reader in `language` sees, or null.
 *
 * - In a language the document is offered in, that language's own row.
 * - Otherwise, or when that row is empty, the first offered language that has
 *   one — the original, as the class's first language wrote it.
 * - `onlyWhenOffered` stops at the first rule for a language the document is
 *   not offered in, so the caller's fallback answers.
 *
 * A row in a language the document no longer lists is ignored, and kept: the
 * language may be listed again.
 */
export function pickTranslation<V>(args: {
  rows: readonly TranslationRow<V>[] | null | undefined
  offered: readonly string[] | null | undefined
  language: string
  isEmpty: (value: V | null | undefined) => boolean
  onlyWhenOffered?: boolean
}): PickedTranslation<V> | null {
  const rows = args.rows ?? []
  const rowIn = (language: string) =>
    rows.find((row) => row.language === language && !args.isEmpty(row.value))

  if (isOfferedIn(args.offered, args.language)) {
    const own = rowIn(args.language)
    if (own) return { value: own.value as V, language: args.language }
  } else if (args.onlyWhenOffered) {
    return null
  }

  const candidates = args.offered?.length ? args.offered : rows.map((row) => row.language ?? '')
  for (const language of candidates) {
    const row = rowIn(language)
    if (row) return { value: row.value as V, language }
  }
  return null
}

/**
 * The language a plain write lands in: the request's, where the document is
 * offered in it, else its first language. A writer that knows only one value —
 * a CSV row, a proposed correction — is writing the copy a reader in its own
 * locale sees.
 */
export function writeLanguage(offered: readonly string[] | null | undefined, language: string) {
  const languages = offered ?? []
  return languages.includes(language) ? language : (languages[0] ?? language)
}

/** `rows` with `language`'s value replaced, or added after the rest. */
export function upsertTranslation<V>(
  rows: readonly TranslationRow<V>[] | null | undefined,
  language: string,
  value: V | null,
): TranslationRow<V>[] {
  const next = (rows ?? []).map(({ id, language: rowLanguage, value: rowValue }) => ({
    ...(id ? { id } : {}),
    language: rowLanguage,
    value: rowValue,
  }))
  const index = next.findIndex((row) => row.language === language)
  if (index >= 0) next[index] = { ...next[index], value }
  else next.push({ language, value })
  return next
}
