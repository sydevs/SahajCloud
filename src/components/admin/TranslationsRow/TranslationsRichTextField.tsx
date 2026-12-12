'use client'

import type { SerializedEditorState } from 'lexical'
import type { RichTextFieldClientComponent } from 'payload'

import { useField } from '@payloadcms/ui'
import { toWords } from 'payload/shared'
import React, { useMemo, useRef, useState } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { hasRichText } from '@/lib/translations/catalog'
import { markdownToLexical } from '@/lib/translations/richText'

import { TranslationLexicalEditor, type TranslationLexicalValue } from './TranslationLexicalEditor'
import { EnglishReference, TranslationsRow } from './TranslationsRow'
import { rowReview, useTranslationReview, type ReviewedKey } from './useReview'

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
  const dotted = custom?.path as string

  const { value, setValue, showError } = useField<TranslationLexicalValue>()
  const review = useTranslationReview(globalSlug)
  const reviewed: ReviewedKey = { path: dotted, innerKey: null, plural: false }
  const row = rowReview(review, reviewed, value)
  const fillText = typeof row.code === 'string' ? row.code : ''
  const fill = useMemo(() => (fillText ? markdownToLexical(fillText) : null), [fillText])
  const [cleared, setCleared] = useState(false)
  const filled = useRef<HTMLDivElement>(null)
  const showsFill = fill !== null && !hasRichText(value) && !cleared

  if (row.hidden) return null

  const handleChange = (next: SerializedEditorState) => {
    setCleared(!hasRichText(next))
    setValue(next)
    row.edited(next)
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
          row.english !== undefined && (
            <EnglishReference
              value={typeof row.english === 'string' ? row.english : ''}
              isLoading={review.isLoading}
              isError={review.isError}
            />
          )
        }
        source={showsFill ? review.fillLabel : null}
        translationKey={dotted}
        review={row}
        readOnly={readOnly}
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
