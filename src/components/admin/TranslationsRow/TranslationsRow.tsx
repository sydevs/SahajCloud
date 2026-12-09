'use client'

import type { LengthStatus } from './lengthStatus'

import { CheckboxInput, ErrorIcon, FieldDescription, Pill, WarningIcon } from '@payloadcms/ui'
import React from 'react'

import type { ReviewState } from '@/lib/translations/review'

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
  /** The key's review state and how its checkbox moves it; a `null` state draws no checkbox. */
  review: { state: ReviewState | null; toggle: (reviewed: boolean) => void }
  readOnly?: boolean
  /** The preview looked for this key while it was focused, and it is not on screen. */
  absentFromPreview?: boolean
  children: React.ReactNode
}

/**
 * One translation key: its name and description, the input, and one line
 * under it carrying the English on the left and the key's state on the right
 * — where the text comes from, its length against the limit, and its review.
 * A review mark whose English or text moved since reads unticked, flagged for
 * another look.
 */
export const TranslationsRow: React.FC<TranslationsRowProps> = ({
  title,
  description,
  path,
  english,
  source,
  length,
  translationKey,
  review: { state, toggle },
  readOnly,
  absentFromPreview,
  children,
}) => (
  <div className="translations-row" data-translation-key={translationKey}>
    <div className="translations-row__layout">
      <div className="translations-row__header">
        <div className="translations-row__title">{title}</div>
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
              <Pill pillStyle="light-gray" size="small">
                {source}
              </Pill>
            )}
            {length && <LengthCount length={length} />}
            {state === 'stale' && (
              <Pill pillStyle="warning" size="small">
                Needs re-review
              </Pill>
            )}
            {state && (
              <CheckboxInput
                checked={state === 'reviewed'}
                label="Reviewed"
                onToggle={() => toggle(state !== 'reviewed')}
                readOnly={readOnly}
              />
            )}
          </div>
        </div>
        {absentFromPreview && <div className="field-description">Not on this preview screen.</div>}
      </div>
    </div>
  </div>
)

/**
 * The English beside a translation, tagged rather than quoted so a reader
 * tells source from target at a glance. Shared by the single-input row and
 * each plural form, so they read identically.
 */
export const EnglishReference: React.FC<{
  /** The English a reader of English sees; empty renders nothing. */
  value: string
  isLoading?: boolean
  isError?: boolean
}> = ({ value, isLoading, isError }) => {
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
