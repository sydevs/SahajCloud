import type { GlobalConfig } from 'payload'

import { weMeditatePreviewUrl } from '@/lib/env'
import { livePreviewUrl } from '@/lib/livePreview/url'
import type { TranslationsSchema } from '@/lib/translations/catalog'
import { translationsGlobalParts } from '@/lib/translations/globalParts'

import translationsSchema from './translationsSchema.json' with { type: 'json' }

export const wmWebTranslationsSchema = translationsSchema as unknown as TranslationsSchema
const parts = translationsGlobalParts('wm-web-translations', wmWebTranslationsSchema)

export const WeMeditateWebTranslations: GlobalConfig = {
  slug: 'wm-web-translations',
  admin: {
    group: 'WeMeditate Web',
    // The home page in the edited locale — every string here renders on it (WeMeditateWeb#80).
    //
    // ⚠ Reads `locale`, never `data`, and ends in a slash: the `url` below spells out both.
    //
    // ⚠ **And no `secret`.** Only `pages/preview/` reads one; anywhere else it rides the
    // panel's URL into Sentry's session replay, which this site runs, for no reader.
    livePreview: {
      // The credential rides again because every route now scrubs a token; #773 stripped it
      // when only `/preview` did, and a translator was left reading published copy (#776).
      //
      // Reads `locale`, never `data`: a data-dependent URL re-resolves on save and clobbers
      // a tab's repoint (#708).
      url: ({ locale }) =>
        livePreviewUrl({
          base: weMeditatePreviewUrl(),
          // ⚠ The trailing slash is load-bearing. A tab's relative target
          // (`map`) resolves against this URL: under `/fr/` it becomes
          // `/fr/map`, but under `/fr` it hoists to `/map` and the edited
          // locale is silently lost.
          path: locale.code === 'en' ? '' : `${locale.code}/`,
          params: { scope: 'wm-web-translations' },
        }),
    },
  },
  versions: {
    max: 10,
    // Object form, not `drafts: true` — see the note on the Sahaj Atlas
    // translations global. All three translations globals set this since
    // #709.
    drafts: {
      localizeStatus: true,
    },
  },
  custom: parts.custom,
  endpoints: parts.endpoints,
  hooks: parts.hooks,
  // ⚠ Distinct across the three projects: payload-oapi names a global's components after its
  // label, and a shared name fails the whole OpenAPI document (docs/rules/openapi.md).
  label: 'Web Translations',
  fields: parts.fields,
}
