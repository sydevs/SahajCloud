'use client'

import type { JSONFieldClientComponent } from 'payload'

import { FieldError, FieldLabel, useField, useLocale } from '@payloadcms/ui'
import { toWords } from 'payload/shared'
import React, { useCallback, useEffect, useMemo, useRef } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import type { SchemaEntry } from '@/fields/translationsField'

import { AutoGrowTextarea } from './AutoGrowTextarea'
import { translationKey } from './focusTarget'
import { lengthStatus } from './lengthStatus'
import { pluralCategoriesForLocale } from './plural'
import { PluralInputs } from './PluralInputs'
import { TranslationsRow } from './TranslationsRow'
import { useEnglishTranslation } from './useEnglishTranslation'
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
  const locale = useLocale()
  const isEnglish = locale?.code === 'en'
  const localeCode = locale?.code ?? 'en'

  const { absent, focus } = useTranslationFocus()
  const { data, isLoading, isError } = useEnglishTranslation(isEnglish ? null : globalSlug)
  const englishMap = useMemo(() => {
    if (!data || typeof data !== 'object') return null
    const root = data as Record<string, unknown>
    const container = parentGroup
      ? (root[parentGroup] as Record<string, unknown> | undefined)
      : root
    return (container?.[name] ?? null) as Record<string, string> | null
  }, [data, name, parentGroup])

  const handleChange = useCallback(
    (key: string, next: string) => {
      setValue({ ...(value ?? {}), [key]: next })
    },
    [setValue, value],
  )

  // A delegated listener on the field, not on each row: moving between rows,
  // in this field or the next, sends the next key with no clear between them,
  // so the outline moves rather than flickering off.
  const wrap = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const element = wrap.current
    if (!element) return

    const onFocusIn = (event: FocusEvent) => {
      const key = rowKey(event.target)
      if (key) focus(key)
    }
    const onFocusOut = (event: FocusEvent) => {
      if (!rowKey(event.relatedTarget)) focus(null)
    }

    element.addEventListener('focusin', onFocusIn)
    element.addEventListener('focusout', onFocusOut)
    return () => {
      element.removeEventListener('focusin', onFocusIn)
      element.removeEventListener('focusout', onFocusOut)
    }
  }, [focus])

  const renderEntry = (entry: SchemaEntry) => {
    const title = toWords(entry.key.replace(/_/g, '-'))
    const path = `${name}.${entry.key}`
    const dotted = translationKey(name, parentGroup, entry.key)

    // A plural key is one grouped row of per-category inputs (only the
    // categories this locale uses) sharing a single length counter.
    if (entry.plural) {
      const categories = pluralCategoriesForLocale(localeCode)
      const pluralValues = categories.map((cat) => value?.[`${entry.key}_${cat}`] ?? '')
      return (
        <TranslationsRow
          key={entry.key}
          title={title}
          description={entry.description || undefined}
          path={path}
          englishValue=""
          isEnglish={isEnglish}
          hideEnglish
          length={lengthStatus(pluralValues, entry.maxLength, entry.strict === true)}
          translationKey={dotted}
          absentFromPreview={absent === dotted}
        >
          <PluralInputs
            baseKey={entry.key}
            localeCode={localeCode}
            categories={categories}
            isEnglish={isEnglish}
            values={value ?? {}}
            englishMap={englishMap}
            isLoadingEnglish={isLoading}
            isErrorEnglish={isError}
            readOnly={readOnly}
            onChange={handleChange}
          />
        </TranslationsRow>
      )
    }

    const currentValue = value?.[entry.key] ?? ''
    return (
      <TranslationsRow
        key={entry.key}
        title={title}
        description={entry.description || undefined}
        path={path}
        englishValue={isEnglish ? '' : (englishMap?.[entry.key] ?? '')}
        isEnglish={isEnglish}
        isLoadingEnglish={isLoading}
        isErrorEnglish={isError}
        length={lengthStatus(currentValue, entry.maxLength, entry.strict === true)}
        translationKey={dotted}
        absentFromPreview={absent === dotted}
      >
        <AutoGrowTextarea
          value={currentValue}
          onChange={(next) => handleChange(entry.key, next)}
          readOnly={readOnly}
          placeholder="Enter translation..."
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
      <div className="field-type__wrap" ref={wrap}>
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
