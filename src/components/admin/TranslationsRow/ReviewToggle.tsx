'use client'

import { CheckboxInput, Pill } from '@payloadcms/ui'
import React from 'react'

import type { ReviewState } from '@/lib/translations/review'

/**
 * A key's review mark, as a checkbox a manager can tick and untick. A mark
 * whose English or text moved since reads unticked, flagged for another look.
 */
export const ReviewToggle: React.FC<{
  state: ReviewState | null
  onToggle: (reviewed: boolean) => void
  readOnly?: boolean
}> = ({ state, onToggle, readOnly }) => {
  if (!state) return null
  return (
    <div className="translations-row__review">
      {state === 'stale' && (
        <Pill pillStyle="warning" size="small">
          Needs re-review
        </Pill>
      )}
      <CheckboxInput
        checked={state === 'reviewed'}
        className="translations-row__review-checkbox"
        label="Reviewed"
        onToggle={() => onToggle(state !== 'reviewed')}
        readOnly={readOnly}
      />
    </div>
  )
}
