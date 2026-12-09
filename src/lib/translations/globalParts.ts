/**
 * What every translations global carries beyond its tabs: the schema on
 * `custom` (so a server reader finds it by slug), the reference the admin rows
 * read, the save hook that stores deltas and review marks, the read hook that
 * resolves layers for API clients, and the hidden `review` field.
 */

import type { TranslationsSchema } from './catalog'
import type { Endpoint, GlobalConfig, JSONField } from 'payload'

import { managersOnlyFieldAccess } from '@/plugins/access'

import { resolveTranslationsHook, translationsCustom } from './read'
import { translationReferenceEndpoint } from './referenceEndpoint'
import { REVIEW_FIELD } from './review'
import { storeTranslationDeltas } from './save'

export function translationsGlobalParts(schema: TranslationsSchema): {
  custom: GlobalConfig['custom']
  endpoints: Endpoint[]
  hooks: NonNullable<GlobalConfig['hooks']>
  reviewField: JSONField
} {
  return {
    custom: translationsCustom(schema),
    endpoints: [translationReferenceEndpoint],
    hooks: {
      beforeChange: [storeTranslationDeltas],
      afterRead: [resolveTranslationsHook],
    },
    reviewField: {
      name: REVIEW_FIELD,
      type: 'json',
      localized: true,
      // Hidden, not absent: the rows' "Mark reviewed" writes it through form state.
      admin: { hidden: true },
      access: { read: managersOnlyFieldAccess, update: managersOnlyFieldAccess },
    },
  }
}
