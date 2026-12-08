'use client'

import { useField } from '@payloadcms/ui'
import { useCallback, useMemo } from 'react'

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

export interface ReviewEntry {
  key: ReviewedKey
  own: unknown
}

/**
 * The review marks in the form, and how to read and write one. The marks save
 * with the form as they stand, so what a row shows checked is what is stored.
 * Every English locale is a source, reviewed by nobody: `stateOf` answers
 * `null` there, and nothing is marked.
 */
export function useReview(reference: TranslationReference | null, locale: string) {
  const reviewable = !isEnglish(locale)
  const { value, setValue } = useField<ReviewMarks>({ path: REVIEW_FIELD })
  const marks = useMemo<ReviewMarks>(() => (isReviewMarks(value) ? value : {}), [value])

  const textOf = useCallback(
    (key: ReviewedKey, own: unknown) => readerText(key, own, reference?.code[key.path]),
    [reference],
  )

  const stateOf = useCallback(
    (key: ReviewedKey, own: unknown): ReviewState | null =>
      reviewable && reference
        ? reviewState(marks[key.path], reference.english[key.path], textOf(key, own))
        : null,
    [marks, reference, reviewable, textOf],
  )

  /** Marks each entry reviewed against the text a reader sees now, or takes its mark away. */
  const setReviewed = useCallback(
    (entries: ReviewEntry[], reviewed: boolean) => {
      if (!reviewable || !reference) return
      const next = { ...marks }
      for (const { key, own } of entries) {
        const english = reference.english[key.path]
        const text = textOf(key, own)
        if (reviewed && english !== undefined && text !== undefined) {
          next[key.path] = reviewMark(english, text)
        } else {
          delete next[key.path]
        }
      }
      setValue(next)
    },
    [marks, reference, reviewable, setValue, textOf],
  )

  /**
   * After an edit: typing is reviewing, so a key holding text of its own is
   * marked against it, and a key cleared back to the machine text is not.
   */
  const edited = useCallback(
    (key: ReviewedKey, own: unknown, hasOwnText: boolean) =>
      setReviewed([{ key, own }], hasOwnText),
    [setReviewed],
  )

  return { reviewable, stateOf, setReviewed, edited }
}
