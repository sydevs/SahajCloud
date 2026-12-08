'use client'

import type { LengthStatus } from './lengthStatus'

import { ErrorIcon, FieldDescription, WarningIcon } from '@payloadcms/ui'
import React from 'react'

import { EnglishReference } from './EnglishReference'

export interface TranslationsRowProps {
  title: string
  description?: string
  /** Field path — namespaces the rendered FieldDescription (required by it). */
  path: string
  englishValue: string
  isEnglish: boolean
  isLoadingEnglish?: boolean
  isErrorEnglish?: boolean
  /** Suppress the row-level English reference (plural rows show one per input). */
  hideEnglish?: boolean
  /** Live character-length status for the current value(s); `null` = no limit. */
  length?: LengthStatus | null
  /** The dotted key the Live Preview marks this string with, where it marks one. */
  translationKey?: string
  /** The key's review state and its button, beside the title. */
  review?: React.ReactNode
  /** Under the input: the button that puts the machine text in the field. */
  actions?: React.ReactNode
  /** The preview looked for this key while it was focused, and it is not on screen. */
  absentFromPreview?: boolean
  children: React.ReactNode
}

export const TranslationsRow: React.FC<TranslationsRowProps> = ({
  title,
  description,
  path,
  englishValue,
  isEnglish,
  isLoadingEnglish,
  isErrorEnglish,
  hideEnglish,
  length,
  translationKey,
  absentFromPreview,
  review,
  actions,
  children,
}) => {
  return (
    <div className="translations-row" data-translation-key={translationKey}>
      <div className="translations-row__layout">
        <div className="translations-row__header">
          <div className="translations-row__title">{title}</div>
          {review}
          {/* Payload's own field-description component, for a consistent look. */}
          <FieldDescription
            className="translations-row__description"
            description={description}
            path={path}
          />
        </div>
        <div className="translations-row__input-cell">
          {children}
          {actions}
          {/* Advisory unless the key is `strict`, in which case going over is
            refused on save and the row says so. Reuses the field-description
            style, and stays one line high in every state (the icon is sized to
            the text line) so going over never shifts the row. */}
          {length && (
            <div
              className={[
                'field-description',
                'translations-row__length',
                length.over && 'translations-row__length--over',
                length.blocking && 'translations-row__length--blocking',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {length.blocking ? <ErrorIcon /> : length.over && <WarningIcon />}
              <span>
                {length.over
                  ? `${length.length} / ${length.maxLength} characters${
                      length.blocking ? ' — over the limit, this will not save' : ''
                    }`
                  : `max ${length.maxLength} characters`}
              </span>
            </div>
          )}
          {absentFromPreview && (
            <div className="field-description translations-row__absent">
              Not on this preview screen.
            </div>
          )}
          {!hideEnglish && (
            <EnglishReference
              value={englishValue}
              isEnglish={isEnglish}
              isLoading={isLoadingEnglish}
              isError={isErrorEnglish}
            />
          )}
        </div>
      </div>
    </div>
  )
}
