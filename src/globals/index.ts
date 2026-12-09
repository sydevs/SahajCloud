import type { TranslationsSchema } from '@/lib/translations/catalog'
import type { TranslationsSlug } from '@/lib/translations/machineFiles'

import { SahajAtlasConfig } from './SahajAtlasConfig/SahajAtlasConfig'
import {
  atlasTranslationsSchema,
  SahajAtlasTranslations,
} from './SahajAtlasTranslations/SahajAtlasTranslations'
import { WeMeditateAppConfig } from './WeMeditateAppConfig/WeMeditateAppConfig'
import { WeMeditateAppStatus } from './WeMeditateAppStatus/WeMeditateAppStatus'
import {
  WeMeditateAppTranslations,
  wmAppTranslationsSchema,
} from './WeMeditateAppTranslations/WeMeditateAppTranslations'
import { WeMeditateWebConfig } from './WeMeditateWebConfig/WeMeditateWebConfig'
import {
  WeMeditateWebTranslations,
  wmWebTranslationsSchema,
} from './WeMeditateWebTranslations/WeMeditateWebTranslations'

export const globals = [
  WeMeditateWebConfig,
  WeMeditateWebTranslations,
  WeMeditateAppConfig,
  WeMeditateAppTranslations,
  WeMeditateAppStatus,
  SahajAtlasConfig,
  SahajAtlasTranslations,
]

/**
 * The three translations globals, each with the schema that declares its keys.
 *
 * Read by the machine-translation tooling and the daily prune, both of which
 * answer the same question for all three at once. The barrel is where it lives
 * because nothing else may reach into a global's folder.
 */
export const TRANSLATIONS_TARGETS: { slug: TranslationsSlug; schema: TranslationsSchema }[] = [
  { slug: 'wm-web-translations', schema: wmWebTranslationsSchema },
  { slug: 'wm-app-translations', schema: wmAppTranslationsSchema },
  { slug: 'sy-atlas-translations', schema: atlasTranslationsSchema },
]

export {
  SahajAtlasConfig,
  SahajAtlasTranslations,
  WeMeditateAppConfig,
  WeMeditateAppStatus,
  WeMeditateAppTranslations,
  WeMeditateWebConfig,
  WeMeditateWebTranslations,
}
