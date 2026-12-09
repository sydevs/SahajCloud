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
 * The schema declaring each translations global's keys, read by the
 * machine-translation tooling. The barrel is where it lives because nothing
 * else may reach into a global's folder.
 */
export const TRANSLATIONS_SCHEMAS: Record<TranslationsSlug, TranslationsSchema> = {
  'wm-web-translations': wmWebTranslationsSchema,
  'wm-app-translations': wmAppTranslationsSchema,
  'sy-atlas-translations': atlasTranslationsSchema,
}

export {
  SahajAtlasConfig,
  SahajAtlasTranslations,
  WeMeditateAppConfig,
  WeMeditateAppStatus,
  WeMeditateAppTranslations,
  WeMeditateWebConfig,
  WeMeditateWebTranslations,
}
