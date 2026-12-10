'use client'

import type { JSONFieldClientComponent } from 'payload'

import { FieldError, FieldLabel, useField } from '@payloadcms/ui'
import { toWords } from 'payload/shared'
import React, { useMemo } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import type { SchemaEntry } from '@/fields/translationsField'
import { isFilled, leafPath } from '@/lib/translations/catalog'
import {
  pluralCategoriesFor,
  pluralFormIn,
  pluralStorageKey,
} from '@/lib/translations/pluralCategories'

import { FilledTextarea } from './FilledTextarea'
import { lengthStatus } from './lengthStatus'
import { PluralInputs } from './PluralInputs'
import { EnglishReference, TranslationsRow } from './TranslationsRow'
import { ownValue, rowReview, useTranslationReview, type ReviewedKey } from './useReview'
import { useTranslationFocus } from './useTranslationFocus'

import './styles.css'

const rowKey = (target: EventTarget | null) =>
  (target instanceof Element
    ? target.closest<HTMLElement>('[data-translation-key]')?.dataset.translationKey
    : null) ?? null

export const TranslationsRowField: JSONFieldClientComponent = ({ field, readOnly }) => {
  const { name, label, localized, required, admin: { custom } = {} } = field

  const schemaEntries = useMemo<SchemaEntry[]>(
    () => (custom?.schemaEntries as SchemaEntry[] | undefined) ?? [],
    [custom?.schemaEntries],
  )
  const globalSlug = (custom?.globalSlug as string | undefined) ?? null
  const parentGroup = (custom?.parentGroup as string | undefined) ?? null

  const { value, setValue, showError } = useField<Record<string, string>>()
  const { absent, focus } = useTranslationFocus()
  const review = useTranslationReview(globalSlug)
  const { isLoading, isError, localeCode, fillLabel } = review

  const renderEntry = (entry: SchemaEntry) => {
    const title = toWords(entry.key.replace(/_/g, '-'))
    const path = `${name}.${entry.key}`
    const dotted = leafPath(parentGroup, name, entry.key)
    const reviewed: ReviewedKey = {
      path: dotted,
      innerKey: entry.key,
      plural: entry.plural === true,
    }
    const row = rowReview(review, reviewed, ownValue(reviewed, value))
    if (row.hidden) return null
    const { english, code } = row

    const change = (storageKey: string, next: string) => {
      const nextValue = { ...(value ?? {}), [storageKey]: next }
      setValue(nextValue)
      row.edited(ownValue(reviewed, nextValue))
    }
    const shared = {
      title,
      description: entry.description || undefined,
      path,
      translationKey: dotted,
      absentFromPreview: absent === dotted,
      review: row,
      readOnly,
    }

    // A plural key is one row of per-category inputs (only the categories
    // this locale uses), sharing a single length counter.
    if (entry.plural) {
      const categories = pluralCategoriesFor(localeCode)
      const codeForms = typeof code === 'object' ? code : null
      const shown = categories.map((cat) => {
        const stored = value?.[pluralStorageKey(entry.key, cat)]
        return isFilled(stored) ? stored : (pluralFormIn(codeForms, cat) ?? '')
      })
      const showsCode =
        codeForms !== null &&
        categories.some((cat) => !isFilled(value?.[pluralStorageKey(entry.key, cat)]))
      return (
        <TranslationsRow
          key={entry.key}
          {...shared}
          source={showsCode ? fillLabel : null}
          length={lengthStatus(shown, entry.maxLength, entry.strict === true)}
        >
          <PluralInputs
            baseKey={entry.key}
            localeCode={localeCode}
            categories={categories}
            values={value ?? {}}
            english={english === undefined ? null : typeof english === 'object' ? english : {}}
            code={codeForms}
            isLoadingEnglish={isLoading}
            isErrorEnglish={isError}
            readOnly={readOnly}
            onChange={change}
          />
        </TranslationsRow>
      )
    }

    const stored = value?.[entry.key] ?? ''
    const fill = typeof code === 'string' ? code : undefined
    const shown = isFilled(stored) ? stored : (fill ?? '')
    return (
      <TranslationsRow
        key={entry.key}
        {...shared}
        english={
          english !== undefined && (
            <EnglishReference
              value={typeof english === 'string' ? english : ''}
              isLoading={isLoading}
              isError={isError}
            />
          )
        }
        source={fill !== undefined && shown === fill ? fillLabel : null}
        length={lengthStatus(shown, entry.maxLength, entry.strict === true)}
      >
        <FilledTextarea
          value={stored}
          fill={fill}
          onChange={(next) => change(entry.key, next)}
          readOnly={readOnly}
          ariaLabel={`Translation for ${entry.key}`}
        />
      </TranslationsRow>
    )
  }

  return (
    <div
      className={['field-type', 'json', showError && 'error', readOnly && 'read-only']
        .filter(Boolean)
        .join(' ')}
      style={mergeFieldStyles(field.admin)}
    >
      <FieldLabel label={label} localized={localized} required={required} />
      {/* Not a control: it follows focus among the rows' own inputs. Delegated
          on the field, not on each row: moving between rows, in this field or
          the next, sends the next key with no clear between them, so the
          outline moves rather than flickering off. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div
        className="field-type__wrap"
        onFocus={(event) => {
          const key = rowKey(event.target)
          if (key) focus(key)
        }}
        onBlur={(event) => {
          if (!rowKey(event.relatedTarget)) focus(null)
        }}
      >
        <FieldError path={name} showError={showError} />
        {schemaEntries.length === 0 ? (
          <div
            style={{
              padding: 'calc(var(--base) * 0.5)',
              color: 'var(--theme-elevation-500)',
            }}
          >
            No translation keys defined in schema.
          </div>
        ) : (
          schemaEntries.map(renderEntry)
        )}
      </div>
    </div>
  )
}

export default TranslationsRowField
