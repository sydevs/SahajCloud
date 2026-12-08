/**
 * Review marks: which translations a person has checked, against which copy.
 *
 * A translations global keeps one hidden, localized `review` field holding a
 * mark per key — a fingerprint of the English and of the text a reviewer saw.
 * The state is derived, never stored: a key with no mark is still the
 * machine's; one whose English or text has moved since is due another look.
 * English is the source and carries no marks. A stale override still wins —
 * the mark only flags it.
 *
 * Pure, and shared by the save hook and the admin, which must fingerprint the
 * same text the same way.
 */

import { canonicalText, isFilled, textHash, type TranslationLeaf } from './catalog'
import { PLURAL_CATEGORIES, type PluralCategory } from './pluralCategories'
import { lexicalToMarkdown } from './richText'

export interface ReviewMark {
  english: string
  text: string
}

export type ReviewMarks = Record<string, ReviewMark>

export type ReviewState = 'machine' | 'reviewed' | 'stale'

export const REVIEW_STATE_LABELS: Record<ReviewState, string> = {
  machine: 'Machine',
  reviewed: 'Reviewed',
  stale: 'Needs re-review',
}

/** The field each translations global keeps its marks in. */
export const REVIEW_FIELD = 'review'

export function reviewMark(english: string, text: string): ReviewMark {
  return { english: textHash(english), text: textHash(text) }
}

/**
 * A key's state, from its mark and the canonical English and text a reader of
 * the locale sees now.
 */
export function reviewState(
  mark: ReviewMark | undefined,
  english: string | undefined,
  text: string | undefined,
): ReviewState {
  if (!mark) return 'machine'
  if (english === undefined || text === undefined) return 'stale'
  return mark.english === textHash(english) && mark.text === textHash(text) ? 'reviewed' : 'stale'
}

export function isReviewMarks(value: unknown): value is ReviewMarks {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

type Forms = Partial<Record<PluralCategory, string>>

/**
 * The canonical text a reader of a locale sees for a key: the locale's own
 * value where it holds one, form by form for a plural, else what code
 * supplies. `own` is a stored value or the admin's form value.
 */
export function readerText(
  l: Pick<TranslationLeaf, 'innerKey' | 'plural'>,
  own: unknown,
  code: unknown,
): string | undefined {
  const leaf = l as TranslationLeaf
  if (l.innerKey === null) {
    const markdown = typeof own === 'object' && own !== null ? lexicalToMarkdown(own) : ''
    return markdown.trim().length > 0 ? markdown : canonicalText(leaf, code)
  }
  if (!l.plural) return isFilled(own) ? own : canonicalText(leaf, code)
  const mine = (typeof own === 'object' && own !== null ? own : {}) as Forms
  const theirs = (typeof code === 'object' && code !== null ? code : {}) as Forms
  const forms: Forms = {}
  for (const category of PLURAL_CATEGORIES) {
    const form = isFilled(mine[category]) ? mine[category] : theirs[category]
    if (form !== undefined) forms[category] = form
  }
  return canonicalText(leaf, forms)
}

/** `GET /api/globals/<slug>/translation-reference?locale=…`, what the admin rows show beside each key. */
export interface TranslationReference {
  /** Each key's English as a reader sees it, canonical (`canonicalText`): what a mark hashes. */
  english: Record<string, string>
  /** The same English as stored: a string, a family of plural forms, or Markdown. */
  englishValue: Record<string, string | Partial<Record<PluralCategory, string>>>
  /**
   * What code supplies in the locale, shown as the placeholder: its machine
   * translation, or in English the schema's `default`. A string, a family of
   * plural forms, or Markdown for a richText key.
   */
  code: Record<string, string | Partial<Record<PluralCategory, string>>>
}
