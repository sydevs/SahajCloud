import type { EventQualityInput } from './types'

import { isRecord } from '@/lib/utilities/isRecord'
import { pickTranslation, type TranslationRow } from '@/plugins/translatableFields'

const isBlank = (value: unknown) =>
  value === null || value === undefined || (typeof value === 'string' && value.trim() === '')

/** A field's text in `language`, else in the first offered language that has it. */
function copyIn(rows: unknown, offered: string[], language: string | undefined) {
  if (!language || !Array.isArray(rows)) return null
  return (
    pickTranslation({ rows: rows as TranslationRow[], offered, language, isEmpty: isBlank })
      ?.value ?? null
  )
}

/** The translatable fields the checks read, each beside the rows it is stored as. */
const TOP_LEVEL = ['title', 'description', 'website'] as const
const IN_ADDRESS = ['venueName', 'room'] as const

/**
 * The event as the checks judge it, wherever it holds translation rows: each
 * translatable field's copy in the class's first language — the original,
 * which every other language is read against — and the languages still
 * missing a title or a description that another language has.
 *
 * A field whose rows are absent is left as it came, so a hand-written input
 * and one already resolved by a read pass through unchanged.
 */
export function translatedCopy(event: EventQualityInput): EventQualityInput {
  const doc = event as Record<string, unknown>
  if (!TOP_LEVEL.some((field) => Array.isArray(doc[`${field}Translations`]))) return event

  const offered = Array.isArray(doc.languages) ? (doc.languages as string[]) : []
  const first = offered[0]
  const has = (rows: unknown, language: string) =>
    Array.isArray(rows) &&
    (rows as TranslationRow[]).some((row) => row.language === language && !isBlank(row.value))
  const missingTranslations = offered.filter((language) =>
    [doc.titleTranslations, doc.descriptionTranslations].some(
      (rows) => !has(rows, language) && offered.some((other) => has(rows, other)),
    ),
  )

  const resolved: Record<string, unknown> = { ...doc, missingTranslations }
  for (const field of TOP_LEVEL) {
    const rows = doc[`${field}Translations`]
    if (Array.isArray(rows)) resolved[field] = copyIn(rows, offered, first)
  }
  if (isRecord(doc.address)) {
    const address: Record<string, unknown> = { ...doc.address }
    for (const field of IN_ADDRESS) {
      const rows = address[`${field}Translations`]
      if (Array.isArray(rows)) address[field] = copyIn(rows, offered, first)
    }
    resolved.address = address
  }
  return resolved as EventQualityInput
}
