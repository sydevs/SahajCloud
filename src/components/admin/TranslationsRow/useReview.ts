'use client'

import { useField } from '@payloadcms/ui'
import { useCallback, useMemo } from 'react'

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
 * saves with the form; the save hook keeps it while the stored text is
 * unchanged, and replaces it when the same save types new text.
 */
export function useReview(reference: TranslationReference | null) {
  const { value, setValue } = useField<ReviewMarks>({ path: REVIEW_FIELD })
  const marks = useMemo<ReviewMarks>(() => (isReviewMarks(value) ? value : {}), [value])

  const textOf = useCallback(
    (key: ReviewedKey, own: unknown) => readerText(key, own, reference?.code[key.path]),
    [reference],
  )

  const stateOf = useCallback(
    (key: ReviewedKey, own: unknown): ReviewState | null =>
      reference
        ? reviewState(marks[key.path], reference.english[key.path], textOf(key, own))
        : null,
    [marks, reference, textOf],
  )

  const markReviewed = useCallback(
    (entries: { key: ReviewedKey; own: unknown }[]) => {
      if (!reference) return
      const next = { ...marks }
      for (const { key, own } of entries) {
        const english = reference.english[key.path]
        const text = textOf(key, own)
        if (english !== undefined && text !== undefined) next[key.path] = reviewMark(english, text)
      }
      setValue(next)
    },
    [marks, reference, setValue, textOf],
  )

  return { stateOf, markReviewed }
}
