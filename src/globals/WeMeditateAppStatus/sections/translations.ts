import translationsSchema from '@/globals/WeMeditateAppTranslations/translationsSchema.json' with { type: 'json' }
import { DEFAULT_LOCALE, getLocaleLabel, isValidLocale } from '@/lib/locales'
import { type GroupSpec, type SectionSpec } from '@/lib/status'
import {
  collectTranslationLeaves,
  storedValue,
  type CatalogSchema,
  type Doc,
  type TranslationLeaf,
} from '@/lib/translations/catalog'
import { isEnglish } from '@/lib/translations/machineFiles'
import { machineFileFor } from '@/lib/translations/machineText'
import { englishText } from '@/lib/translations/resolve'
import { marksOf, readerText, reviewState } from '@/lib/translations/review'
import { codeValueFor } from '@/lib/translations/save'

import { isolatedReq, type WeMeditateAppStatusConfig } from './shared'

const SLUG = 'wm-app-translations'
const leaves = collectTranslationLeaves(translationsSchema as CatalogSchema)
const tabs = Object.keys((translationsSchema as CatalogSchema).properties ?? {})

interface Ctx {
  translations: Doc
  english: Doc | null
}

const capitalized = (slug: string) => `${slug.charAt(0).toUpperCase()}${slug.slice(1)}`

/**
 * One row per tab, passing once a manager has reviewed every key in it: the
 * text a reader of the locale sees, against its English as it stands. Every
 * key has text, its machine translation at least, so "is there a value" says
 * nothing. A tab part-way through names its count; one untouched or done
 * needs none. English is the source, so it passes.
 */
const reviewGroup: GroupSpec<Ctx, WeMeditateAppStatusConfig> = {
  key: 'translations-review',
  label: 'Reviewed strings',
  description: 'Every key in each translations tab has been reviewed in this locale.',
  type: 'documents',
  evaluate: async ({ translations, english }, { locale }) => {
    const machine = machineFileFor(SLUG, locale)
    const marks = marksOf(translations)
    const reviewed = (l: TranslationLeaf) =>
      reviewState(
        marks[l.path],
        englishText(l, english),
        readerText(l, storedValue(translations, l), codeValueFor(l, locale, machine)),
      ) === 'reviewed'
    return tabs.map((tab) => {
      const tabLeaves = leaves.filter((l) => l.path.startsWith(`${tab}.`))
      const done = isEnglish(locale) ? tabLeaves.length : tabLeaves.filter(reviewed).length
      const partial = done > 0 && done < tabLeaves.length
      return {
        id: tab,
        label: partial
          ? `${capitalized(tab)} · ${done} of ${tabLeaves.length} reviewed`
          : capitalized(tab),
        checks: [{ key: 'is-reviewed', passed: done === tabLeaves.length }],
      }
    })
  },
}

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
        'A manager marked the text this locale shows for every key in the tab reviewed, against its current English.',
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
    reviewGroup,
  ],
}
