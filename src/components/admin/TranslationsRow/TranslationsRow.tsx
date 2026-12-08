'use client'

import type { LengthStatus } from './lengthStatus'

import { ErrorIcon, FieldDescription, Pill, WarningIcon } from '@payloadcms/ui'
import React from 'react'

export interface TranslationsRowProps {
  title: string
  description?: string
  /** Field path — namespaces the rendered FieldDescription (required by it). */
  path: string
  /** The English beside the input (`EnglishReference`); a plural row shows one per form instead. */
  english?: React.ReactNode
  /** Names where the shown text comes from when the editor saved none of it, e.g. "Machine translated". */
  source?: string | null
  /** Character-length status of the text a reader sees; `null` = no limit. */
  length?: LengthStatus | null
  /** The dotted key the Live Preview marks this string with, where it marks one. */
  translationKey?: string
  /** The key's review checkbox (`ReviewToggle`). */
  review?: React.ReactNode
  /** The preview looked for this key while it was focused, and it is not on screen. */
  absentFromPreview?: boolean
  children: React.ReactNode
}

/**
 * One translation key: its name and description, the input, and one line
 * under it carrying the English on the left and the key's state on the right
 * — where the text comes from, its length against the limit, and its review.
 */
export const TranslationsRow: React.FC<TranslationsRowProps> = ({
  title,
  description,
  path,
  english,
  source,
  length,
  translationKey,
  absentFromPreview,
  review,
  children,
}) => {
  return (
    <div className="translations-row" data-translation-key={translationKey}>
      <div className="translations-row__layout">
        <div className="translations-row__header">
          <div className="translations-row__title">{title}</div>
          {/* Payload's own field-description component, for a consistent look. */}
          <FieldDescription
            className="translations-row__description"
            description={description}
            path={path}
          />
        </div>
        <div className="translations-row__input-cell">
          {children}
          <div className="translations-row__meta">
            {english}
            <div className="translations-row__status">
              {source && (
                <Pill className="translations-row__source" pillStyle="light-gray" size="small">
                  {source}
                </Pill>
              )}
              {length && <LengthCount length={length} />}
              {review}
            </div>
          </div>
          {absentFromPreview && (
            <div className="field-description translations-row__absent">
              Not on this preview screen.
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

/**
 * The longest text against the key's limit. Advisory unless the key is
 * `strict`, whose limit refuses the save, so the row says that it will.
 */
const LengthCount: React.FC<{ length: LengthStatus }> = ({ length }) => (
  <span
    className={[
      'translations-row__length',
      length.over && 'translations-row__length--over',
      length.blocking && 'translations-row__length--blocking',
    ]
      .filter(Boolean)
      .join(' ')}
    title={`At most ${length.maxLength} characters`}
  >
    {length.blocking ? <ErrorIcon /> : length.over && <WarningIcon />}
    {`${length.length}/${length.maxLength}`}
    {length.blocking && ' · will not save'}
  </span>
)
