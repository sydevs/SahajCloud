'use client'

import type { JSONFieldClientComponent } from 'payload'

import { FieldError, FieldLabel, useField, useLocale } from '@payloadcms/ui'
import { toWords } from 'payload/shared'
import React, { useCallback, useEffect, useMemo, useRef } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import type { SchemaEntry } from '@/fields/translationsField'
import { PLURAL_CATEGORIES } from '@/lib/translations/pluralCategories'

import { AutoGrowTextarea } from './AutoGrowTextarea'
import { translationKey } from './focusTarget'
import { lengthStatus } from './lengthStatus'
import { pluralCategoriesForLocale } from './plural'
import { PluralInputs } from './PluralInputs'
import { useReviewFilter } from './reviewFilter'
import { ReviewStatus } from './ReviewStatus'
import { TranslationsRow } from './TranslationsRow'
import { UseCodeText } from './UseCodeText'
import { useReview, type ReviewedKey } from './useReview'
import { useTranslationFocus } from './useTranslationFocus'
import { useTranslationReference } from './useTranslationReference'

import './styles.css'

/** A plural key's forms out of the leaf group's flat `<key>_<category>` pairs. */
function pluralForms(
  value: Record<string, string> | null | undefined,
  key: string,
): Record<string, string> {
  const forms: Record<string, string> = {}
  for (const category of PLURAL_CATEGORIES) {
    const form = value?.[`${key}_${category}`]
    if (typeof form === 'string') forms[category] = form
  }
  return forms
}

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
  const { data: reference, isLoading, isError } = useTranslationReference(globalSlug, localeCode)
  const { stateOf, markReviewed } = useReview(reference)
  const filter = useReviewFilter(globalSlug)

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
    const reviewed: ReviewedKey = {
      path: dotted,
      innerKey: entry.key,
      plural: entry.plural === true,
    }
    const code = reference?.code[dotted]
    const english = reference?.englishValue[dotted]
    // English is the source: nothing to review, and its placeholder is its own default.
    const own = entry.plural ? pluralForms(value, entry.key) : value?.[entry.key]
    const state = isEnglish ? null : stateOf(reviewed, own)
    if (filter === 'unreviewed' && state === 'reviewed') return null
    const review = (
      <ReviewStatus
        state={state}
        readOnly={readOnly}
        onMark={() => markReviewed([{ key: reviewed, own }])}
      />
    )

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
          review={review}
        >
          <PluralInputs
            baseKey={entry.key}
            localeCode={localeCode}
            categories={categories}
            isEnglish={isEnglish}
            values={value ?? {}}
            english={typeof english === 'object' ? english : null}
            code={typeof code === 'object' ? code : null}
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
        englishValue={isEnglish || typeof english !== 'string' ? '' : english}
        isEnglish={isEnglish}
        isLoadingEnglish={isLoading}
        isErrorEnglish={isError}
        length={lengthStatus(currentValue, entry.maxLength, entry.strict === true)}
        translationKey={dotted}
        absentFromPreview={absent === dotted}
        review={review}
        actions={
          currentValue ? null : (
            <UseCodeText
              text={typeof code === 'string' ? code : undefined}
              readOnly={readOnly}
              onUse={() => typeof code === 'string' && handleChange(entry.key, code)}
            />
          )
        }
      >
        <AutoGrowTextarea
          value={currentValue}
          onChange={(next) => handleChange(entry.key, next)}
          readOnly={readOnly}
          placeholder={typeof code === 'string' ? code : 'Enter translation...'}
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
