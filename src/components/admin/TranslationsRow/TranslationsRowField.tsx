'use client'

import type { JSONFieldClientComponent } from 'payload'

import { FieldError, FieldLabel, useField, useLocale } from '@payloadcms/ui'
import { toWords } from 'payload/shared'
import React, { useEffect, useMemo, useRef } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import type { SchemaEntry } from '@/fields/translationsField'
import { formsIn, isFilled } from '@/lib/translations/catalog'
import { isEnglish as isEnglishLocale } from '@/lib/translations/machineFiles'
import { pluralCategoriesFor } from '@/lib/translations/pluralCategories'

import { EnglishReference } from './EnglishReference'
import { FilledTextarea } from './FilledTextarea'
import { translationKey } from './focusTarget'
import { lengthStatus } from './lengthStatus'
import { formIn, PluralInputs } from './PluralInputs'
import { useReviewFilter } from './reviewFilter'
import { ReviewToggle } from './ReviewToggle'
import { sourceLabel } from './sourceLabel'
import { TranslationsRow } from './TranslationsRow'
import { useReview, type ReviewedKey } from './useReview'
import { useTranslationFocus } from './useTranslationFocus'
import { useTranslationReference } from './useTranslationReference'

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
  const { data: reference, isLoading, isError } = useTranslationReference(globalSlug, localeCode)
  const { stateOf, setReviewed, edited } = useReview(reference, localeCode)
  const filter = useReviewFilter(globalSlug)
  const source = sourceLabel(localeCode)
  const regional = !isEnglish && isEnglishLocale(localeCode)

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
    const english = isEnglish ? undefined : (reference?.englishValue[dotted] ?? '')
    // A regional English has no text of its own in code: its reader gets English.
    const code = reference?.code[dotted] ?? (regional ? english : undefined)
    const own = entry.plural ? formsIn(value, entry.key) : value?.[entry.key]
    const state = stateOf(reviewed, own)
    if (filter === 'unreviewed' && state === 'reviewed') return null

    // Typing is reviewing: an edit marks the key against its new text, and
    // clearing it back to the machine text takes the mark away.
    const change = (storageKey: string, next: string) => {
      const nextValue = { ...(value ?? {}), [storageKey]: next }
      setValue(nextValue)
      const nextOwn = entry.plural ? formsIn(nextValue, entry.key) : next
      edited(reviewed, nextOwn, entry.plural ? Object.keys(nextOwn).length > 0 : isFilled(next))
    }
    const review = (
      <ReviewToggle
        state={state}
        readOnly={readOnly}
        onToggle={(on) => setReviewed([{ key: reviewed, own }], on)}
      />
    )

    // A plural key is one row of per-category inputs (only the categories
    // this locale uses), sharing a single length counter.
    if (entry.plural) {
      const categories = pluralCategoriesFor(localeCode)
      const codeForms = typeof code === 'object' ? code : null
      const shown = categories.map((cat) => {
        const stored = value?.[`${entry.key}_${cat}`]
        return isFilled(stored) ? stored : (formIn(codeForms, cat) ?? '')
      })
      const showsCode =
        codeForms !== null && categories.some((cat) => !isFilled(value?.[`${entry.key}_${cat}`]))
      return (
        <TranslationsRow
          key={entry.key}
          title={title}
          description={entry.description || undefined}
          path={path}
          source={showsCode ? source : null}
          length={lengthStatus(shown, entry.maxLength, entry.strict === true)}
          translationKey={dotted}
          absentFromPreview={absent === dotted}
          review={review}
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
        title={title}
        description={entry.description || undefined}
        path={path}
        english={
          english !== undefined && (
            <EnglishReference
              value={typeof english === 'string' ? english : ''}
              isLoading={isLoading}
              isError={isError}
            />
          )
        }
        source={fill !== undefined && shown === fill ? source : null}
        length={lengthStatus(shown, entry.maxLength, entry.strict === true)}
        translationKey={dotted}
        absentFromPreview={absent === dotted}
        review={review}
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
