import translationsSchema from '@/globals/WeMeditateAppTranslations/translationsSchema.json' with { type: 'json' }
import { DEFAULT_LOCALE, getLocaleLabel, isValidLocale } from '@/lib/locales'
import { type GroupSpec, type SectionSpec } from '@/lib/status'
import {
  collectTranslationLeaves,
  storedValue,
  type CatalogSchema,
} from '@/lib/translations/catalog'
import { isEnglish } from '@/lib/translations/machineFiles'
import { machineFileFor } from '@/lib/translations/machineText'
import { englishText } from '@/lib/translations/resolve'
import {
  isReviewMarks,
  readerText,
  REVIEW_FIELD,
  reviewState,
  type ReviewMarks,
} from '@/lib/translations/review'
import { codeValueFor } from '@/lib/translations/save'

import { isolatedReq, type WeMeditateAppStatusConfig } from './shared'

const SLUG = 'wm-app-translations'
const leaves = collectTranslationLeaves(translationsSchema as CatalogSchema)
const tabs = Object.keys((translationsSchema as CatalogSchema).properties ?? {})

type Doc = Record<string, unknown>

interface Ctx {
  translations: Doc
  english: Doc | null
}

const capitalized = (slug: string) => `${slug.charAt(0).toUpperCase()}${slug.slice(1)}`

/**
 * One group per tab: a key passes once a manager has reviewed the text a
 * reader of the locale sees, against its English as it stands. Every key has
 * text, its machine translation at least, so "is there a value" no longer
 * says anything. English is the source, so it passes.
 */
const tabAggregateGroups: GroupSpec<Ctx, WeMeditateAppStatusConfig>[] = tabs.map((tabSlug) => {
  const tabLeaves = leaves.filter((l) => l.path.startsWith(`${tabSlug}.`))
  return {
    key: `translations-${tabSlug}`,
    label: `${capitalized(tabSlug)} strings`,
    description: `Every key under the ${capitalized(tabSlug)} translations tab has been reviewed in this locale.`,
    type: 'aggregate',
    threshold: tabLeaves.length,
    rowDisplay: 'collapse-passing',
    evaluate: async ({ translations, english }, { locale }) => {
      const machine = isEnglish(locale) ? undefined : machineFileFor(SLUG, locale)
      const marks: ReviewMarks = isReviewMarks(translations[REVIEW_FIELD])
        ? (translations[REVIEW_FIELD] as ReviewMarks)
        : {}
      const items = tabLeaves.map((l) => {
        const label = l.path.slice(tabSlug.length + 1)
        const passed =
          isEnglish(locale) ||
          reviewState(
            marks[l.path],
            englishText(l, english),
            readerText(l, storedValue(translations, l), codeValueFor(l, locale, machine)),
          ) === 'reviewed'
        return { id: label, label, checks: [{ key: 'is-reviewed', passed }] }
      })
      return { items }
    },
  }
})

export const translationsSection: SectionSpec<WeMeditateAppStatusConfig, Ctx> = {
  key: 'translations',
  label: 'Translations',
  description:
    'Every translations tab has been reviewed in this locale and an admin has signed off.',
  tutorialLink: 'https://example.com/tutorials/translations',
  checks: {
    'is-published': {
      label: 'Translations published',
      description: 'The translations global is published for this locale.',
    },
    'is-reviewed': {
      label: 'Reviewed',
      description:
        'A manager marked the text this locale shows for the key reviewed, against its current English.',
    },
  },
  prepare: async ({ payload, locale, req }) => {
    const read = async (code: string) =>
      (await payload.findGlobal({
        slug: SLUG,
        locale: code as never,
        fallbackLocale: false,
        depth: 0,
        req: isolatedReq(req),
      })) as unknown as Doc
    const [translations, english] = await Promise.all([
      read(locale),
      locale === DEFAULT_LOCALE ? Promise.resolve(null) : read(DEFAULT_LOCALE),
    ])
    return { translations, english: english ?? translations }
  },
  groups: [
    {
      key: 'publish-status',
      label: 'Publish status',
      description: 'Translations have been published for this locale.',
      type: 'documents',
      evaluate: async ({ translations }, { locale }) => {
        const isPublished = translations._status === 'published'
        const localeLabel = isValidLocale(locale) ? getLocaleLabel(locale) : locale
        return [
          {
            id: locale,
            label: `Translations in ${localeLabel}`,
            checks: [{ key: 'is-published', passed: isPublished }],
          },
        ]
      },
    },
    ...tabAggregateGroups,
  ],
}
