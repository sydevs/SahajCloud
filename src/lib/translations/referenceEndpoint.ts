/**
 * `GET /api/globals/<slug>/translation-reference?locale=…` — the copy a
 * translator works beside, for every key of one translations global: the
 * English a reader sees, and what code already supplies in the locale. The
 * machine files never reach the browser except through this.
 */

import type { TranslationReference } from './review'
import type { Endpoint } from 'payload'

import { z } from 'zod'

import { parseQuery, requireActiveManager } from '@/lib/endpoints'
import { isValidLocale } from '@/lib/locales'

import { canonicalText, storedValue } from './catalog'
import { isEnglish } from './machineFiles'
import { machineFileFor } from './machineText'
import { translationLayers, translationLeavesOf } from './read'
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
    if (!slug) return Response.json({ errors: [{ message: 'No global.' }] }, { status: 400 })
    const { locale } = parsed.data
    const leaves = translationLeavesOf(req.payload, slug)
    const { englishOverride } = await translationLayers({ payload: req.payload, req }, slug, 'en')
    const machine = isEnglish(locale) ? undefined : machineFileFor(slug, locale)

    const body: TranslationReference = { english: {}, englishValue: {}, code: {} }
    for (const l of leaves) {
      const stored = storedValue(englishOverride, l) ?? l.english
      const value = l.innerKey === null ? canonicalText(l, stored) : stored
      const english = canonicalText(l, stored)
      if (english !== undefined) body.english[l.path] = english
      if (value !== undefined)
        body.englishValue[l.path] = value as TranslationReference['englishValue'][string]
      const code = codeValueFor(l, locale, machine)
      if (code !== undefined) body.code[l.path] = code as TranslationReference['code'][string]
    }
    return Response.json(body)
  },
}
