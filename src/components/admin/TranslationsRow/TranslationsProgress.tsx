'use client'

import type { UIFieldClientComponent } from 'payload'

import { useFormFields, useLocale } from '@payloadcms/ui'
import React, { useEffect, useMemo, useRef } from 'react'

import { ratioTone } from '@/components/admin/helpers/tones'
import { Progress } from '@/components/admin/Progress'

import { ownValue, type ReviewBarKey } from './TranslationsReviewBar'
import { useReview } from './useReview'
import { useTranslationReference } from './useTranslationReference'

/** How many of a tab's keys want a look: never reviewed, or reviewed before a change. */
interface Owed {
  machine: number
  stale: number
}

/**
 * shortcut: Payload renders a tab's label as text and takes no component for
 * it, so the count is a data attribute on its button, drawn by styles.css.
 * Move it into the label once Payload renders a tab label component.
 */
function paintTabCounts(from: HTMLElement | null, owed: Owed[] | null): void {
  const buttons =
    from
      ?.closest('form')
      ?.querySelector('.tabs-field__tabs')
      ?.querySelectorAll<HTMLElement>('.tabs-field__tab-button') ?? []
  buttons.forEach((button, index) => {
    const tab = owed?.[index]
    const count = tab ? tab.machine + tab.stale : 0
    if (!tab || count === 0) {
      delete button.dataset.owed
      button.removeAttribute('title')
      return
    }
    button.dataset.owed = String(count)
    button.title = [
      tab.machine > 0 && `${tab.machine} not reviewed`,
      tab.stale > 0 && `${tab.stale} need${tab.stale === 1 ? 's' : ''} re-review`,
    ]
      .filter(Boolean)
      .join(' · ')
  })
}

/**
 * Above a translations global's tabs, in a locale other than English: how
 * many of all its keys are reviewed, as a bar, and on each tab how many still
 * want a look. Follows the form, so a tick shows before the save.
 */
export const TranslationsProgress: UIFieldClientComponent = ({ field }) => {
  const custom = field.admin?.custom as
    { globalSlug?: string; tabs?: { keys: ReviewBarKey[] }[] } | undefined
  const globalSlug = custom?.globalSlug ?? null
  const tabs = useMemo(() => custom?.tabs ?? [], [custom?.tabs])
  const keys = useMemo(() => tabs.flatMap((tab) => tab.keys), [tabs])
  const localeCode = useLocale()?.code ?? 'en'
  const { data: reference } = useTranslationReference(globalSlug, localeCode)
  const { reviewable, stateOf } = useReview(reference, localeCode)
  const values = useFormFields(([fields]) => keys.map((key) => fields[key.field]?.value))
  const root = useRef<HTMLDivElement>(null)

  const shown = reviewable && reference !== null && reference !== undefined
  let index = 0
  const owed: Owed[] = tabs.map((tab) => {
    const counts = { machine: 0, stale: 0 }
    for (const key of tab.keys) {
      const state = shown ? stateOf(key, ownValue(key, values[index])) : 'reviewed'
      index++
      if (state === 'machine') counts.machine++
      else if (state === 'stale') counts.stale++
    }
    return counts
  })

  useEffect(() => {
    paintTabCounts(root.current, shown ? owed : null)
  })
  useEffect(() => {
    const from = root.current
    return () => paintTabCounts(from, null)
  }, [])

  if (!shown) return <div ref={root} hidden />

  const stale = owed.reduce((sum, tab) => sum + tab.stale, 0)
  const reviewed = keys.length - owed.reduce((sum, tab) => sum + tab.machine + tab.stale, 0)

  return (
    <div ref={root} className="translations-progress">
      <div className="translations-progress__counts">
        <strong>{reviewed}</strong>
        {` of ${keys.length} keys reviewed`}
        {stale > 0 && ` · ${stale} need${stale === 1 ? 's' : ''} re-review`}
      </div>
      <div className="translations-progress__bar">
        <Progress
          value={reviewed}
          max={keys.length}
          tone={ratioTone(reviewed, keys.length)}
          label="Keys reviewed"
        />
      </div>
    </div>
  )
}

export default TranslationsProgress
