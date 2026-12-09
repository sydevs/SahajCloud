'use client'

import type { UIFieldClientComponent } from 'payload'

import { Button } from '@payloadcms/ui'
import React from 'react'

import type { ReviewState } from '@/lib/translations/review'

import { setReviewFilter } from './reviewFilter'
import { useKeyStates, type FormKey } from './useReview'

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
  const custom = field.admin?.custom as { globalSlug?: string; keys?: FormKey[] } | undefined
  const globalSlug = custom?.globalSlug ?? null
  const review = useKeyStates(globalSlug, custom?.keys ?? [])

  if (!review || !globalSlug) return null

  const { entries, states, setReviewed, filter } = review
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
