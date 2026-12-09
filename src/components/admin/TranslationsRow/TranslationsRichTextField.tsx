'use client'

import type { SerializedEditorState } from 'lexical'
import type { RichTextFieldClientComponent } from 'payload'

import { useField, useLocale } from '@payloadcms/ui'
import { toWords } from 'payload/shared'
import React, { useMemo, useRef, useState } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { hasRichText } from '@/lib/translations/catalog'
import { isEnglish as isEnglishLocale } from '@/lib/translations/machineFiles'
import { lexicalToMarkdown, markdownToLexical } from '@/lib/translations/richText'

import { EnglishReference } from './EnglishReference'
import { useReviewFilter } from './reviewFilter'
import { ReviewToggle } from './ReviewToggle'
import { sourceLabel } from './sourceLabel'
import { TranslationLexicalEditor, type TranslationLexicalValue } from './TranslationLexicalEditor'
import { TranslationsRow } from './TranslationsRow'
import { useReview, type ReviewedKey } from './useReview'
import { useTranslationReference } from './useTranslationReference'

import './styles.css'

/**
 * Field replacement for richText translation keys. Renders the same
 * `TranslationsRow` layout as string keys — only the input differs.
 * The input here is a minimal Lexical editor matching `basicRichTextEditor`
 * (Bold, Italic, Link). Code holds richText as Markdown; with nothing saved,
 * the editor shows that text as a tree to edit in place, which stays out of
 * the form until the editor changes it, as a string row's fill does.
 */
export const TranslationsRichTextField: RichTextFieldClientComponent = ({ field, readOnly }) => {
  const { name, admin: { description, custom } = {} } = field
  const translationKey = (custom?.translationKey as string | undefined) ?? name
  const globalSlug = (custom?.globalSlug as string | undefined) ?? null
  const dotted = (custom?.path as string | undefined) ?? translationKey

  const { value, setValue, showError } = useField<TranslationLexicalValue>()
  const locale = useLocale()
  const localeCode = locale?.code ?? 'en'
  const isEnglish = localeCode === 'en'

  const { data: reference, isLoading, isError } = useTranslationReference(globalSlug, localeCode)
  const { stateOf, setReviewed, edited } = useReview(reference, localeCode)
  const filter = useReviewFilter(globalSlug)
  const reviewed: ReviewedKey = { path: dotted, innerKey: null, plural: false }
  const english = reference?.englishValue[dotted]
  const englishText = typeof english === 'string' ? english : ''
  const code = reference?.code[dotted]
  const fillText =
    typeof code === 'string' ? code : isEnglishLocale(localeCode) && !isEnglish ? englishText : ''
  const fill = useMemo(
    () => (fillText ? (markdownToLexical(fillText) as SerializedEditorState) : null),
    [fillText],
  )
  const state = stateOf(reviewed, value)
  const [cleared, setCleared] = useState(false)
  const filled = useRef<HTMLDivElement>(null)
  const showsFill = fill !== null && !hasRichText(value) && !cleared

  if (filter === 'unreviewed' && state === 'reviewed') return null

  const handleChange = (next: SerializedEditorState) => {
    const text = hasRichText(next)
    // The fill reaching the editor answers with itself; that is no edit.
    if (!hasRichText(value) && fill && lexicalToMarkdown(next) === lexicalToMarkdown(fill)) return
    setCleared(!text)
    setValue(next)
    edited(reviewed, next, text)
  }

  return (
    <div
      className={['field-type', 'richText', showError && 'error', readOnly && 'read-only']
        .filter(Boolean)
        .join(' ')}
      style={mergeFieldStyles(field.admin)}
    >
      <TranslationsRow
        title={toWords(translationKey.replace(/_/g, '-'))}
        description={typeof description === 'string' ? description : undefined}
        path={name}
        english={
          !isEnglish && (
            <EnglishReference value={englishText} isLoading={isLoading} isError={isError} />
          )
        }
        source={showsFill ? sourceLabel(localeCode) : null}
        translationKey={dotted}
        review={
          <ReviewToggle
            state={state}
            readOnly={readOnly}
            onToggle={(on) => setReviewed([{ key: reviewed, own: value }], on)}
          />
        }
      >
        <div ref={filled}>
          <TranslationLexicalEditor
            path={name}
            value={showsFill ? fill : value}
            onChange={handleChange}
            readOnly={readOnly}
            ariaLabel={`Translation for ${translationKey}`}
            machine={showsFill}
            // Leaving for the toolbar is still editing: an emptied editor stays empty.
            onBlur={(event) => {
              if (!filled.current?.contains(event.relatedTarget as Node | null)) setCleared(false)
            }}
          />
        </div>
      </TranslationsRow>
    </div>
  )
}

export default TranslationsRichTextField
