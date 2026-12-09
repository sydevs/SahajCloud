'use client'

import type { UIFieldClientComponent } from 'payload'

import { Pill, useFormFields, useLocale } from '@payloadcms/ui'
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { ratioTone } from '@/components/admin/helpers/tones'
import { Progress } from '@/components/admin/Progress'

import { countsText, ownValue, type ReviewBarKey } from './TranslationsReviewBar'
import { useReview } from './useReview'
import { useTranslationReference } from './useTranslationReference'

/**
 * The tab buttons of the form `from` sits in, in tab order, once `from` is shown.
 *
 * shortcut: Payload renders a tab's label as text and takes no component for
 * it, so a tab's count is portalled into its button, where Payload puts its
 * own error pill. Move it into the label once Payload renders a tab label component.
 */
function useTabButtons(from: React.RefObject<HTMLElement | null>, shown: boolean): HTMLElement[] {
  const [buttons, setButtons] = useState<HTMLElement[]>([])
  useEffect(() => {
    setButtons(
      Array.from(
        from.current
          ?.closest('form')
          ?.querySelector('.tabs-field__tabs')
          ?.querySelectorAll<HTMLElement>('.tabs-field__tab-button') ?? [],
      ),
    )
  }, [from, shown])
  return buttons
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
  const tabOf = useMemo(() => tabs.flatMap((tab, index) => tab.keys.map(() => index)), [tabs])
  const localeCode = useLocale()?.code ?? 'en'
  const { data: reference } = useTranslationReference(globalSlug, localeCode)
  const { reviewable, stateOf } = useReview(reference, localeCode)
  const values = useFormFields(([fields]) => keys.map((key) => fields[key.field]?.value))
  const root = useRef<HTMLDivElement>(null)
  const shown = reviewable && Boolean(reference)
  const buttons = useTabButtons(root, shown)

  if (!shown) return null

  const states = keys.map((key, index) => stateOf(key, ownValue(key, values[index])))
  const reviewed = states.filter((state) => state === 'reviewed').length
  const owed = tabs.map(() => 0)
  states.forEach((state, index) => {
    if (state !== 'reviewed') owed[tabOf[index]]++
  })

  return (
    <div ref={root} className="translations-progress">
      <div className="translations-progress__counts">{countsText(states)}</div>
      <div className="translations-progress__bar">
        <Progress
          value={reviewed}
          max={keys.length}
          tone={ratioTone(reviewed, keys.length)}
          label="Keys reviewed"
        />
      </div>
      {buttons.map(
        (button, index) =>
          owed[index] > 0 &&
          createPortal(
            <Pill pillStyle="warning" size="small">
              {owed[index]}
            </Pill>,
            button,
            String(index),
          ),
      )}
    </div>
  )
}

export default TranslationsProgress
