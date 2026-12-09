/**
 * `GET /api/globals/<slug>/translation-reference?locale=…` — the copy a
 * translator works beside, for every key of one translations global: the
 * English a reader sees, and what code already supplies in the locale. The
 * machine files never reach the browser except through this.
 *
 * A richText key's English arrives already canonical, since Markdown is the
 * shape the row shows and the shape a mark hashes.
 */

import type { TranslationReference } from './review'
import type { Endpoint } from 'payload'

import { z } from 'zod'

import { errorResponse, parseQuery, requireActiveManager } from '@/lib/endpoints'
import { isValidLocale } from '@/lib/locales'

import { canonicalText } from './catalog'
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

    const body: TranslationReference = { englishValue: {}, code: {} }
    for (const l of leaves) {
      const stored = englishValue(l, englishOverride)
      const value = l.innerKey === null ? canonicalText(l, stored) : stored
      if (value !== undefined)
        body.englishValue[l.path] = value as TranslationReference['englishValue'][string]
      const code = codeValueFor(l, locale, machine)
      if (code !== undefined) body.code[l.path] = code as TranslationReference['code'][string]
    }
    return Response.json(body)
  },
}
