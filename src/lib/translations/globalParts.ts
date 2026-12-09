/**
 * What every translations global carries: the schema on `custom` (so a server
 * reader finds it by slug), the reference the admin rows read, the save hook
 * that stores deltas and review marks, the read hook that resolves layers for
 * API clients, and its fields — the review progress, the tabs and the hidden
 * `review` field.
 */

import type { TranslationsSchema } from './catalog'
import type { TranslationsSlug } from './machineFiles'
import type { TranslationReference } from './review'
import type { Endpoint, Field, GlobalConfig } from 'payload'

import { z } from 'zod'

import { buildTranslationTabs, translationsProgressField } from '@/fields/translationsField'
import { errorResponse, parseQuery, requireActiveManager } from '@/lib/endpoints'
import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'
import { managersOnlyFieldAccess } from '@/plugins/access'

import { machineFileFor } from './availableLocales'
import { canonicalText } from './catalog'
import { isEnglish } from './machineFiles'
import { englishOverrides, resolveTranslationsHook, translationLeavesOf } from './read'
import { englishValue } from './resolve'
import { REVIEW_FIELD } from './review'
import { codeValueFor, storeTranslationDeltas } from './save'

const querySchema = z.object({
  locale: z.string().refine(isValidLocale, 'Unknown locale.'),
})

/**
 * `GET /api/globals/<slug>/translation-reference?locale=…` — the copy a
 * translator works beside, for every key: the English a reader sees, and what a
 * reader of the locale gets with nothing saved. The machine files never reach
 * the browser except through this. A richText key's English arrives canonical,
 * the shape the row shows and a mark hashes.
 */
const translationReferenceEndpoint: Endpoint = {
  path: '/translation-reference',
  method: 'get',
  handler: async (req) => {
    const denied = requireActiveManager(req)
    if (denied) return denied
    const parsed = parseQuery(req, querySchema)
    if (!parsed.ok) return parsed.response

    const slug = req.routeParams?.global as string | undefined
    if (!slug) return errorResponse('No global.', 400)
    const { locale } = parsed.data
    const leaves = translationLeavesOf(req.payload, slug)
    const englishOverride = await englishOverrides({ payload: req.payload, req }, slug)
    const machine = machineFileFor(slug, locale)
    // A regional English has no text of its own in code: its reader gets the English.
    const regional = isEnglish(locale) && locale !== DEFAULT_LOCALE

    const body: TranslationReference = { englishValue: {}, code: {} }
    for (const l of leaves) {
      const stored = englishValue(l, englishOverride)
      const value = l.innerKey === null ? canonicalText(l, stored) : stored
      if (value !== undefined)
        body.englishValue[l.path] = value as TranslationReference['englishValue'][string]
      const code = regional ? value : codeValueFor(l, locale, machine)
      if (code !== undefined) body.code[l.path] = code as TranslationReference['code'][string]
    }
    return Response.json(body)
  },
}

export function translationsGlobalParts(
  slug: TranslationsSlug,
  schema: TranslationsSchema,
): {
  custom: GlobalConfig['custom']
  endpoints: Endpoint[]
  hooks: NonNullable<GlobalConfig['hooks']>
  fields: Field[]
} {
  return {
    // `translationsSchema` is where `leavesOfConfig` finds the declaration by
    // slug. `resolvesPublishState` takes the global out of the access layer's
    // published-only clause, because that clause answers `{}` before any hook
    // runs — `resolveTranslationsHook` is the publish gate instead.
    custom: { translationsSchema: schema, resolvesPublishState: true },
    endpoints: [translationReferenceEndpoint],
    hooks: {
      beforeChange: [storeTranslationDeltas],
      afterRead: [resolveTranslationsHook],
    },
    fields: [
      translationsProgressField(schema, slug),
      { type: 'tabs', tabs: buildTranslationTabs(schema, slug) },
      {
        name: REVIEW_FIELD,
        type: 'json',
        localized: true,
        // Hidden, not absent: the rows' Reviewed boxes write it through form state.
        admin: { hidden: true },
        access: { read: managersOnlyFieldAccess, update: managersOnlyFieldAccess },
      },
    ],
  }
}
