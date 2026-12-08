'use client'

import type { RichTextFieldClientComponent } from 'payload'

import { useField, useLocale } from '@payloadcms/ui'
import { toWords } from 'payload/shared'
import React, { useCallback } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { markdownToLexical } from '@/lib/translations/richText'

import { EnglishReference } from './EnglishReference'
import { useReviewFilter } from './reviewFilter'
import { ReviewStatus } from './ReviewStatus'
import { TranslationLexicalEditor, type TranslationLexicalValue } from './TranslationLexicalEditor'
import { TranslationsRow } from './TranslationsRow'
import { UseCodeText } from './UseCodeText'
import { useReview, type ReviewedKey } from './useReview'
import { useTranslationReference } from './useTranslationReference'

import './styles.css'

/** Whether an editor state holds any text. */
function hasText(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false
  const obj = node as Record<string, unknown>
  if (typeof obj.text === 'string' && obj.text.trim()) return true
  const children = Array.isArray(obj.children) ? obj.children : obj.root ? [obj.root] : []
  return children.some(hasText)
}

/**
 * Field replacement for richText translation keys. Renders the same
 * `TranslationsRow` layout as string keys — only the input differs.
 * The input here is a minimal Lexical editor matching `basicRichTextEditor`
 * (Bold, Italic, Link). Code holds richText as Markdown, so the machine text
 * shows as Markdown beneath an empty editor, and goes in as a tree.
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
  const { stateOf, markReviewed } = useReview(reference)
  const filter = useReviewFilter(globalSlug)
  const reviewed: ReviewedKey = { path: dotted, innerKey: null, plural: false }
  const code = reference?.code[dotted]
  const codeText = typeof code === 'string' ? code : undefined
  const english = reference?.englishValue[dotted]
  const state = isEnglish ? null : stateOf(reviewed, value)
  const empty = !hasText(value)

  const handleChange = useCallback(
    (next: NonNullable<TranslationLexicalValue>) => {
      setValue(next)
    },
    [setValue],
  )

  if (filter === 'unreviewed' && state === 'reviewed') return null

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
        englishValue={isEnglish || typeof english !== 'string' ? '' : english}
        isEnglish={isEnglish}
        isLoadingEnglish={isLoading}
        isErrorEnglish={isError}
        review={
          <ReviewStatus
            state={state}
            readOnly={readOnly}
            onMark={() => markReviewed([{ key: reviewed, own: value }])}
          />
        }
        actions={
          empty && codeText ? (
            <>
              <EnglishReference
                value={codeText}
                isEnglish={false}
                label={isEnglish ? 'Default' : 'Machine'}
              />
              <UseCodeText
                text={codeText}
                readOnly={readOnly}
                onUse={() =>
                  setValue(markdownToLexical(codeText) as NonNullable<TranslationLexicalValue>)
                }
              />
            </>
          ) : null
        }
      >
        <TranslationLexicalEditor
          value={value}
          onChange={handleChange}
          readOnly={readOnly}
          ariaLabel={`Translation for ${translationKey}`}
        />
      </TranslationsRow>
    </div>
  )
}

export default TranslationsRichTextField
