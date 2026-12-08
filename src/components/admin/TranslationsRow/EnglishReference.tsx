'use client'

import React from 'react'

export interface EnglishReferenceProps {
  /** The English a reader of English sees; empty renders nothing. */
  value: string
  isLoading?: boolean
  isError?: boolean
}

/**
 * The English beside a translation, tagged rather than quoted so a reader
 * tells source from target at a glance. Shared by the single-input row and
 * each plural form, so they read identically.
 */
export const EnglishReference: React.FC<EnglishReferenceProps> = ({
  value,
  isLoading,
  isError,
}) => {
  const text = isLoading ? 'Loading…' : isError ? 'English unavailable' : value
  if (!text) return null
  return (
    <div
      className={[
        'translations-row__english',
        (isLoading || isError) && 'translations-row__english--placeholder',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <abbr className="translations-row__lang" title="English">
        EN
      </abbr>
      <span className="translations-row__english-text">{text}</span>
    </div>
  )
}
