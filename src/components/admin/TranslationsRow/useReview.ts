'use client'

import { useField } from '@payloadcms/ui'
import { useCallback, useMemo } from 'react'

import { canonicalText } from '@/lib/translations/catalog'
import { isEnglish } from '@/lib/translations/machineFiles'
import {
  isReviewMarks,
  readerText,
  REVIEW_FIELD,
  reviewMark,
  reviewState,
  type ReviewMarks,
  type ReviewState,
  type TranslationReference,
} from '@/lib/translations/review'

export interface ReviewedKey {
  /** The declared dotted path the marks and the reference are keyed by. */
  path: string
  innerKey: string | null
  plural: boolean
}

/**
 * The review marks in the form, and how to read and write one. A mark set here
 * saves with the form; the save hook keeps it while the text a reader sees is
 * unchanged, and replaces it when the same save changes that text. Every
 * English locale is a source, reviewed by nobody: `stateOf` answers `null`
 * there, as the save hook writes no marks for one.
 */
export function useReview(reference: TranslationReference | null, locale: string) {
  const reviewable = !isEnglish(locale)
  const { value, setValue } = useField<ReviewMarks>({ path: REVIEW_FIELD })
  const marks = useMemo<ReviewMarks>(() => (isReviewMarks(value) ? value : {}), [value])

  const textOf = useCallback(
    (key: ReviewedKey, own: unknown) => readerText(key, own, reference?.code[key.path]),
    [reference],
  )

  /** The English a mark hashes: the reference's stored value, made canonical. */
  const englishOf = useCallback(
    (key: ReviewedKey) => canonicalText(key, reference?.englishValue[key.path]),
    [reference],
  )

  const stateOf = useCallback(
    (key: ReviewedKey, own: unknown): ReviewState | null =>
      reviewable && reference
        ? reviewState(marks[key.path], englishOf(key), textOf(key, own))
        : null,
    [englishOf, marks, reference, reviewable, textOf],
  )

  const markReviewed = useCallback(
    (entries: { key: ReviewedKey; own: unknown }[]) => {
      if (!reviewable || !reference) return
      const next = { ...marks }
      for (const { key, own } of entries) {
        const english = englishOf(key)
        const text = textOf(key, own)
        if (english !== undefined && text !== undefined) next[key.path] = reviewMark(english, text)
      }
      setValue(next)
    },
    [englishOf, marks, reference, reviewable, setValue, textOf],
  )

  return { reviewable, stateOf, markReviewed }
}
