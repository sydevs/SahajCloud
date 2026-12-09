'use client'

import { useField, useFormFields, useLocale } from '@payloadcms/ui'
import useSWR from 'swr'

import { DEFAULT_LOCALE } from '@/lib/locales'
import { canonicalText, formsIn, isRecord } from '@/lib/translations/catalog'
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

export interface ReviewedKey {
  /** The declared dotted path the marks and the reference are keyed by. */
  path: string
  innerKey: string | null
  plural: boolean
}

/** A key, and the form path of the field holding its value. */
export interface FormKey extends ReviewedKey {
  field: string
}

interface ReviewEntry {
  key: ReviewedKey
  own: unknown
}

/** A key's own value, out of the form value of the field it is stored in. */
export function ownValue(key: Omit<ReviewedKey, 'path'>, fieldValue: unknown): unknown {
  if (key.innerKey === null) return fieldValue
  if (key.plural) return formsIn(fieldValue, key.innerKey)
  return isRecord(fieldValue) ? fieldValue[key.innerKey] : undefined
}

async function readReference(url: string): Promise<TranslationReference> {
  const res = await fetch(url, { credentials: 'include' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return (await res.json()) as TranslationReference
}

/**
 * Everything a translations surface reads before it draws a row: the English
 * and code text beside each key of the edited locale, the review marks over
 * them, and the tab's filter. The marks save with the form as they stand, so
 * what a row shows checked is what is stored. Every English locale is a source,
 * reviewed by nobody: `stateOf` answers `null` there, and nothing is marked.
 *
 * Every row of a tab shares one reference request; a later mount (another tab,
 * another locale) reads it again, so English saved in its own form reaches the
 * next locale opened without a reload.
 */
export function useTranslationReview(globalSlug: string | null) {
  const localeCode = useLocale()?.code ?? DEFAULT_LOCALE
  const reviewable = !isEnglish(localeCode)
  const url = globalSlug
    ? `/api/globals/${globalSlug}/translation-reference?locale=${encodeURIComponent(localeCode)}`
    : null
  const { data, error, isLoading } = useSWR(url, readReference, { revalidateOnFocus: false })
  const reference = data ?? null
  const { value, setValue } = useField<ReviewMarks>({ path: REVIEW_FIELD })
  const marks: ReviewMarks = isReviewMarks(value) ? value : {}
  const filter = useReviewFilter(globalSlug)

  const textOf = (key: ReviewedKey, own: unknown) => readerText(key, own, reference?.code[key.path])

  /** The English a mark hashes: the reference's stored value, made canonical. */
  const englishOf = (key: ReviewedKey) => canonicalText(key, reference?.englishValue[key.path])

  const stateOf = (key: ReviewedKey, own: unknown): ReviewState | null =>
    reviewable && reference ? reviewState(marks[key.path], englishOf(key), textOf(key, own)) : null

  /** Marks each entry reviewed against the text a reader sees now, or takes its mark away. */
  const setReviewed = (entries: ReviewEntry[], reviewed: boolean) => {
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
  }

  return {
    reviewable,
    stateOf,
    setReviewed,
    reference,
    isLoading,
    isError: Boolean(error),
    localeCode,
    /** The source locale, which shows no English beside its own. */
    isDefaultLocale: localeCode === DEFAULT_LOCALE,
    /** What a row calls the text it shows when nothing is saved. */
    fillLabel: reviewable ? 'Machine translated' : 'Default',
    filter,
  }
}

export type TranslationReview = ReturnType<typeof useTranslationReview>

/**
 * One key on its row: the English beside it, the text code supplies, its
 * review state, whether the tab's filter hides it, and how its mark moves.
 * Typing is reviewing: an edit marks the key against its new text, and
 * clearing it takes the mark away.
 */
export function rowReview(review: TranslationReview, key: ReviewedKey, own: unknown) {
  const state = review.stateOf(key, own)
  return {
    english: review.isDefaultLocale ? undefined : (review.reference?.englishValue[key.path] ?? ''),
    code: review.reference?.code[key.path],
    state,
    hidden: review.filter === 'unreviewed' && state === 'reviewed',
    toggle: (on: boolean) => review.setReviewed([{ key, own }], on),
    edited: (next: unknown) =>
      review.setReviewed([{ key, own: next }], canonicalText(key, next) !== undefined),
  }
}

/**
 * Each of `keys` with its own value in the form and its review state, or
 * `null` where nothing is reviewable yet: a surface counting many keys at once.
 */
export function useKeyStates(globalSlug: string | null, keys: FormKey[]) {
  const review = useTranslationReview(globalSlug)
  const values = useFormFields(([fields]) => keys.map((key) => fields[key.field]?.value))
  if (!review.reviewable || !review.reference) return null
  const entries = keys.map((key, index) => ({ key, own: ownValue(key, values[index]) }))
  return { ...review, entries, states: entries.map(({ key, own }) => review.stateOf(key, own)) }
}
