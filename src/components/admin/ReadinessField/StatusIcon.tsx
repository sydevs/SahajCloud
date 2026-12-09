'use client'

import React from 'react'

import { TONE_COLORS } from '@/components/admin/helpers/tones'
import type { GroupCounter } from '@/lib/status/types'

interface StatusIconProps {
  passed: boolean
  /** A check counting toward a whole: shown as "12/33" while partly done. */
  counter?: GroupCounter
  title?: string
}

/** A check's outcome: ✗ before it starts, ✓ once done, and its count in between. */
export const StatusIcon: React.FC<StatusIconProps> = ({ passed, counter, title }) => {
  const partial = !passed && counter && counter.current > 0 ? counter : null
  const tone = passed ? 'success' : partial ? 'warning' : 'danger'
  const label = partial ? `${partial.current} of ${partial.total}` : passed ? 'Passing' : 'Failing'
  return (
    <span
      role="img"
      aria-label={label}
      title={title ?? label}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: TONE_COLORS[tone],
        fontWeight: 600,
        fontVariantNumeric: 'tabular-nums',
      }}
    >
      {partial ? (
        `${partial.current}/${partial.total}`
      ) : (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path
            d={passed ? 'M3 8.5L6.5 12L13 5' : 'M4 4L12 12M12 4L4 12'}
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      )}
    </span>
  )
}
