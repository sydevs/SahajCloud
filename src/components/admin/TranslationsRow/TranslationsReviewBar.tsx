'use client'

import type { UIFieldClientComponent } from 'payload'

import { Button, useFormFields, useLocale } from '@payloadcms/ui'
import React, { useMemo } from 'react'

import { PLURAL_CATEGORIES } from '@/lib/translations/pluralCategories'
import type { ReviewState } from '@/lib/translations/review'

import { setReviewFilter, useReviewFilter } from './reviewFilter'
import { useReview, type ReviewedKey } from './useReview'
import { useTranslationReference } from './useTranslationReference'

/** One key of the tab, and the form path of the field holding its value. */
export interface ReviewBarKey extends ReviewedKey {
  field: string
}

function ownValue(key: ReviewBarKey, fieldValue: unknown): unknown {
  if (key.innerKey === null) return fieldValue
  const blob = (fieldValue && typeof fieldValue === 'object' ? fieldValue : {}) as Record<
    string,
    unknown
  >
  if (!key.plural) return blob[key.innerKey]
  return Object.fromEntries(
    PLURAL_CATEGORIES.map((c) => [c, blob[`${key.innerKey}_${c}`]]).filter(
      ([, form]) => typeof form === 'string',
    ),
  )
}

const COUNT_LABELS: [ReviewState, string][] = [
  ['machine', 'machine'],
  ['stale', 'need re-review'],
  ['reviewed', 'reviewed'],
]

/**
 * The head of each translations tab in a locale other than English: how many
 * of its keys are still the machine's, how many moved since a review and how
 * many are reviewed; a filter to the ones owed a look; and one button marking
 * the whole tab reviewed. Marks save with the form.
 */
export const TranslationsReviewBar: UIFieldClientComponent = ({ field }) => {
  const custom = field.admin?.custom as { globalSlug?: string; keys?: ReviewBarKey[] } | undefined
  const globalSlug = custom?.globalSlug ?? null
  const keys = useMemo(() => custom?.keys ?? [], [custom?.keys])
  const localeCode = useLocale()?.code ?? 'en'
  const { data: reference } = useTranslationReference(globalSlug, localeCode)
  const { stateOf, markReviewed } = useReview(reference)
  const filter = useReviewFilter(globalSlug)
  const values = useFormFields(([fields]) => keys.map((key) => fields[key.field]?.value))

  if (localeCode === 'en' || !globalSlug || !reference) return null

  const entries = keys.map((key, index) => ({ key, own: ownValue(key, values[index]) }))
  const states = entries.map(({ key, own }) => stateOf(key, own))
  const owed = entries.filter((_, index) => states[index] !== 'reviewed')
  const counts = COUNT_LABELS.map(([state, label]) => ({
    count: states.filter((s) => s === state).length,
    label,
  })).filter(({ count }) => count > 0)

  return (
    <div className="translations-review-bar">
      <span className="translations-review-bar__counts">
        {counts.map(({ count, label }) => `${count} ${label}`).join(' · ')}
      </span>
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
          onClick={() => markReviewed(owed)}
        >
          {`Mark all ${owed.length} reviewed`}
        </Button>
      )}
    </div>
  )
}

export default TranslationsReviewBar
