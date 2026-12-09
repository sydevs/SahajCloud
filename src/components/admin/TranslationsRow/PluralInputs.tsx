'use client'

import React from 'react'

import { pluralStorageKey } from '@/lib/translations/pluralCategories'

import { EnglishReference } from './EnglishReference'
import { FilledTextarea } from './FilledTextarea'
import { pluralExampleForCategory } from './plural'

type Forms = Partial<Record<string, string>>

/** A plural form shown in a locale: its own, else what code supplies for it, `other` standing in. */
export const formIn = (forms: Forms | null, category: string): string | undefined =>
  forms?.[category] ?? forms?.other

export interface PluralInputsProps {
  /** Base key; each category is stored at `<baseKey>_<category>`. */
  baseKey: string
  /** Locale being edited — drives the category labels' example counts. */
  localeCode: string
  /** The categories this locale uses (already ordered), from `plural.ts`. */
  categories: string[]
  values: Record<string, string>
  /** English's forms, shown under each input of another locale; `null` in English. */
  english: Forms | null
  /** What code supplies for each form, shown in a form the editor saved nothing for. */
  code: Forms | null
  isLoadingEnglish?: boolean
  isErrorEnglish?: boolean
  readOnly?: boolean
  onChange: (storageKey: string, next: string) => void
}

/**
 * One labelled input per CLDR category the edited locale uses. The label names
 * the category and, where a whole number selects it, an example count. Each
 * form carries the English form a reader of English sees for the same count.
 */
export const PluralInputs: React.FC<PluralInputsProps> = ({
  baseKey,
  localeCode,
  categories,
  values,
  english,
  code,
  isLoadingEnglish,
  isErrorEnglish,
  readOnly,
  onChange,
}) => {
  return (
    <div className="translations-row__plural">
      {categories.map((category) => {
        const storageKey = pluralStorageKey(baseKey, category)
        const example = pluralExampleForCategory(localeCode, category)
        return (
          <div key={category} className="translations-row__plural-item">
            <div className="translations-row__plural-label">
              <span className="translations-row__plural-cat">{category}</span>
              {example !== null && (
                <span className="translations-row__plural-eg">e.g. {example}</span>
              )}
            </div>
            <div className="translations-row__plural-input">
              <FilledTextarea
                value={values[storageKey] ?? ''}
                fill={formIn(code, category)}
                onChange={(next) => onChange(storageKey, next)}
                readOnly={readOnly}
                ariaLabel={`Translation for ${baseKey} (${category})`}
              />
              {english && (
                <EnglishReference
                  value={formIn(english, category) ?? ''}
                  isLoading={isLoadingEnglish}
                  isError={isErrorEnglish}
                />
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
