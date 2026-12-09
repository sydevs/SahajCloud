'use client'

import { useField, useLocale } from '@payloadcms/ui'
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

import { useReviewFilter } from './reviewFilter'
import { useTranslationReference } from './useTranslationReference'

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
function useReview(reference: TranslationReference | null, locale: string) {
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

  /** Marks each entry reviewed against the text a reader sees now, or takes its mark away. */
  const setReviewed = useCallback(
    (entries: ReviewEntry[], reviewed: boolean) => {
      if (!reviewable || !reference) return
      const next = { ...marks }
      for (const { key, own } of entries) {
        const english = englishOf(key)
        const text = textOf(key, own)
        if (reviewed && english !== undefined && text !== undefined) {
          next[key.path] = reviewMark(english, text)
        } else {
          delete next[key.path]
        }
      }
      setValue(next)
    },
    [englishOf, marks, reference, reviewable, setValue, textOf],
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

/**
 * Everything a translations surface reads before it draws a row: the reference
 * for the edited locale, the review marks over it, and the tab's filter.
 *
 * The per-key hide stays at the call site: `TranslationsRowField` applies it
 * per row inside its map, so folding it in here would lose it.
 */
export function useTranslationReview(globalSlug: string | null) {
  const localeCode = useLocale()?.code ?? 'en'
  const { data: reference, isLoading, isError } = useTranslationReference(globalSlug, localeCode)
  const review = useReview(reference, localeCode)
  const filter = useReviewFilter(globalSlug)
  return {
    ...review,
    reference,
    isLoading,
    isError,
    localeCode,
    isEnglish: localeCode === 'en',
    filter,
  }
}
