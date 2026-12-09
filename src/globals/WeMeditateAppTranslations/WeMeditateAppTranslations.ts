import type { GlobalConfig } from 'payload'

import { buildTranslationTabs, translationsProgressField } from '@/fields/translationsField'
import type { TranslationsSchema } from '@/lib/translations/catalog'
import { translationsGlobalParts } from '@/lib/translations/globalParts'

import translationsSchema from './translationsSchema.json' with { type: 'json' }

export const wmAppTranslationsSchema = translationsSchema as unknown as TranslationsSchema
const parts = translationsGlobalParts(wmAppTranslationsSchema)

export const WeMeditateAppTranslations: GlobalConfig = {
  slug: 'wm-app-translations',
  admin: {
    group: 'WeMeditate App',
  },
  versions: {
    max: 10,
    // Object form, not `drafts: true` — see the note on the Sahaj Atlas
    // translations global. With #709 all three translations globals opt in, so
    // "published in French" is a fact the CMS can answer for the app too.
    drafts: {
      localizeStatus: true,
    },
  },
  custom: parts.custom,
  endpoints: parts.endpoints,
  hooks: parts.hooks,
  // ⚠ Distinct across the three projects: payload-oapi names a global's components after its
  // label, and a shared name fails the whole OpenAPI document (docs/rules/openapi.md).
  label: 'App Translations',
  fields: [
    translationsProgressField(wmAppTranslationsSchema, 'wm-app-translations'),
    {
      type: 'tabs',
      tabs: buildTranslationTabs(wmAppTranslationsSchema, 'wm-app-translations'),
    },
    parts.reviewField,
  ],
}
