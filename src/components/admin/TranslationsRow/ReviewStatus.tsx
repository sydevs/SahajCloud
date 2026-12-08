'use client'

import { Button, Pill } from '@payloadcms/ui'
import React from 'react'

import { REVIEW_STATE_LABELS, type ReviewState } from '@/lib/translations/review'

const PILL_STYLE = { machine: 'light', reviewed: 'success', stale: 'warning' } as const

/** A key's review state, and the button that marks what it shows now as reviewed. */
export const ReviewStatus: React.FC<{
  state: ReviewState | null
  onMark: () => void
  readOnly?: boolean
}> = ({ state, onMark, readOnly }) => {
  if (!state) return null
  return (
    <div className="translations-row__review">
      <Pill pillStyle={PILL_STYLE[state]} size="small">
        {REVIEW_STATE_LABELS[state]}
      </Pill>
      {state !== 'reviewed' && !readOnly && (
        <Button buttonStyle="subtle" margin={false} onClick={onMark} size="small">
          Mark reviewed
        </Button>
      )}
    </div>
  )
}
