'use client'

import type { UIFieldClientComponent } from 'payload'

import { Button, useFormFields, useLocale } from '@payloadcms/ui'
import React, { useMemo } from 'react'

import { formsIn, isRecord } from '@/lib/translations/catalog'
import type { ReviewState } from '@/lib/translations/review'

import { setReviewFilter, useReviewFilter } from './reviewFilter'
import { useReview, type ReviewedKey } from './useReview'
import { useTranslationReference } from './useTranslationReference'

/** One key of the tab, and the form path of the field holding its value. */
export interface ReviewBarKey extends ReviewedKey {
  field: string
}

/** A key's own value, out of the form value of the field it is stored in. */
export function ownValue(key: ReviewBarKey, fieldValue: unknown): unknown {
  if (key.innerKey === null) return fieldValue
  if (key.plural) return formsIn(fieldValue, key.innerKey)
  return isRecord(fieldValue) ? fieldValue[key.innerKey] : undefined
}

/** "12 of 40 reviewed · 3 need re-review" */
export function countsText(states: (ReviewState | null)[]): string {
  const reviewed = states.filter((s) => s === 'reviewed').length
  const stale = states.filter((s) => s === 'stale').length
  const parts = [`${reviewed} of ${states.length} reviewed`]
  if (stale > 0) parts.push(`${stale} need${stale === 1 ? 's' : ''} re-review`)
  return parts.join(' · ')
}

/**
 * The head of each translations tab in a locale other than English: how many
 * of its keys are reviewed and how many moved since a review; a filter to the
 * ones owed a look; and one button marking the whole tab reviewed. Marks save
 * with the form.
 */
export const TranslationsReviewBar: UIFieldClientComponent = ({ field }) => {
  const custom = field.admin?.custom as { globalSlug?: string; keys?: ReviewBarKey[] } | undefined
  const globalSlug = custom?.globalSlug ?? null
  const keys = useMemo(() => custom?.keys ?? [], [custom?.keys])
  const localeCode = useLocale()?.code ?? 'en'
  const { data: reference } = useTranslationReference(globalSlug, localeCode)
  const { reviewable, stateOf, setReviewed } = useReview(reference, localeCode)
  const filter = useReviewFilter(globalSlug)
  const values = useFormFields(([fields]) => keys.map((key) => fields[key.field]?.value))

  if (!reviewable || !globalSlug || !reference) return null

  const entries = keys.map((key, index) => ({ key, own: ownValue(key, values[index]) }))
  const states = entries.map(({ key, own }) => stateOf(key, own))
  const owed = entries.filter((_, index) => states[index] !== 'reviewed')

  return (
    <div className="translations-review-bar">
      <span className="translations-review-bar__counts">{countsText(states)}</span>
      <Button
        buttonStyle="secondary"
        margin={false}
        size="small"
        onClick={() => setReviewFilter(globalSlug, filter === 'all' ? 'unreviewed' : 'all')}
      >
        {filter === 'all' ? 'Show only unreviewed' : 'Show all keys'}
      </Button>
      {owed.length > 0 && !field.admin?.readOnly && (
        <Button
          buttonStyle="secondary"
          margin={false}
          size="small"
          onClick={() => setReviewed(owed, true)}
        >
          {`Mark all ${owed.length} reviewed`}
        </Button>
      )}
    </div>
  )
}

export default TranslationsReviewBar
