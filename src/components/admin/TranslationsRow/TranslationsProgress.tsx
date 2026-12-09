'use client'

import type { UIFieldClientComponent } from 'payload'

import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { ratioTone } from '@/components/admin/helpers/tones'
import { Progress } from '@/components/admin/Progress'

import { countsText } from './TranslationsReviewBar'
import { useKeyStates, type FormKey } from './useReview'

/**
 * The tab buttons of the form `from` sits in, in tab order, once `from` is shown.
 *
 * shortcut: Payload renders a tab's label as text and takes no component for
 * it, so a tab's count is portalled into its button, where Payload puts its
 * own error pill. Move it into the label once Payload renders a tab label component.
 * The count wears Payload's own version-count class, as on a document's Versions tab.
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
    { globalSlug?: string; tabs?: { keys: FormKey[] }[] } | undefined
  const tabs = custom?.tabs ?? []
  const tabOf = tabs.flatMap((tab, index) => tab.keys.map(() => index))
  const review = useKeyStates(
    custom?.globalSlug ?? null,
    tabs.flatMap((tab) => tab.keys),
  )
  const root = useRef<HTMLDivElement>(null)
  const buttons = useTabButtons(root, review !== null)

  if (!review) return null

  const { states } = review
  const reviewed = states.filter((state) => state === 'reviewed').length
  const owed = tabs.map(
    (_, tab) =>
      states.filter((state, index) => tabOf[index] === tab && state !== 'reviewed').length,
  )

  return (
    <div ref={root} className="translations-progress">
      <div className="translations-progress__counts">{countsText(states)}</div>
      <div className="translations-progress__bar">
        <Progress
          value={reviewed}
          max={states.length}
          tone={ratioTone(reviewed, states.length)}
          label="Keys reviewed"
        />
      </div>
      {buttons.map(
        (button, index) =>
          owed[index] > 0 &&
          createPortal(
            <span className="pill-version-count">{owed[index]}</span>,
            button,
            String(index),
          ),
      )}
    </div>
  )
}

export default TranslationsProgress
