import type { EventQualityInput } from './types'

import { isRecord } from '@/lib/utilities/isRecord'
import { pickTranslation, type TranslationRow } from '@/plugins/translatableFields'

/**
 * Whether a row holds nothing for the checks to judge. A rich-text tree counts
 * as present whatever it holds: `eventDescriptionText` reads its words, and the
 * emptiness of a description is its own check.
 */
const isEmpty = (value: unknown) =>
  value === null || value === undefined || (typeof value === 'string' && value.trim() === '')

/** The suffix `translatableFieldsPlugin` gives a translatable field's rows. */
const ROWS = 'Translations'

/** Every translatable field at one data level, named by its rows' key. */
const rowsKeys = (level: Record<string, unknown>) =>
  Object.keys(level).filter((key) => key.endsWith(ROWS) && Array.isArray(level[key]))

/** A field's text in `language`, else in the first offered language that has it. */
function copyIn(rows: unknown, offered: string[], language: string | undefined) {
  if (!language || !Array.isArray(rows)) return null
  return (
    pickTranslation({ rows: rows as TranslationRow[], offered, language, isEmpty })?.value ?? null
  )
}

/**
 * The event as the checks judge it, wherever it holds translation rows: each
 * translatable field's copy in the class's first language — the original,
 * which every other language is read against — and the languages still
 * missing a title or a description that another language has.
 *
 * The fields come from the rows the document carries, not from a list here, so
 * a sixth `translatable()` field is judged on the read that first returns it.
 *
 * A field whose rows are absent is left as it came, so a hand-written input
 * and one already resolved by a read pass through unchanged.
 */
export function translatedCopy(event: EventQualityInput): EventQualityInput {
  const doc = event as Record<string, unknown>
  const address = isRecord(doc.address) ? { ...doc.address } : null
  const topLevel = rowsKeys(doc)
  const inAddress = address ? rowsKeys(address) : []
  if (topLevel.length === 0 && inAddress.length === 0) return event

  const offered = Array.isArray(doc.languages) ? (doc.languages as string[]) : []
  const first = offered[0]
  const has = (rows: unknown, language: string) =>
    Array.isArray(rows) &&
    (rows as TranslationRow[]).some((row) => row.language === language && !isEmpty(row.value))
  // Title and description alone: they are what `translations.missing` counts.
  const missingTranslations = offered.filter((language) =>
    [doc.titleTranslations, doc.descriptionTranslations].some(
      (rows) => !has(rows, language) && offered.some((other) => has(rows, other)),
    ),
  )

  const resolved: Record<string, unknown> = { ...doc, missingTranslations }
  for (const key of topLevel)
    resolved[key.slice(0, -ROWS.length)] = copyIn(doc[key], offered, first)
  if (address) {
    for (const key of inAddress) {
      address[key.slice(0, -ROWS.length)] = copyIn(address[key], offered, first)
    }
    resolved.address = address
  }
  return resolved as EventQualityInput
}
