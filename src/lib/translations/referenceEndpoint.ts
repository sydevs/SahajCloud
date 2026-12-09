/**
 * `GET /api/globals/<slug>/translation-reference?locale=…` — the copy a
 * translator works beside, for every key of one translations global: the
 * English a reader sees, and what a reader of the locale gets with nothing saved. The
 * machine files never reach the browser except through this.
 *
 * A richText key's English arrives already canonical, since Markdown is the
 * shape the row shows and the shape a mark hashes.
 */

import type { TranslationReference } from './review'
import type { Endpoint } from 'payload'

import { z } from 'zod'

import { errorResponse, parseQuery, requireActiveManager } from '@/lib/endpoints'
import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'

import { canonicalText } from './catalog'
import { isEnglish } from './machineFiles'
import { machineFileFor } from './machineText'
import { englishOverrides, translationLeavesOf } from './read'
import { englishValue } from './resolve'
import { codeValueFor } from './save'

const querySchema = z.object({
  locale: z.string().refine(isValidLocale, 'Unknown locale.'),
})

export const translationReferenceEndpoint: Endpoint = {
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
