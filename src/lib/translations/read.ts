/**
 * A translations global as its readers see it: an API client over REST, and
 * this server's own readers — registrant emails, event auto-titles, the atlas
 * `<head>`. One loader and one resolver (`./resolve.ts`) serve both, so a
 * reader here never disagrees with what a site renders.
 *
 * Storage holds only what editors typed (`./AGENTS.md`), so a raw read is the
 * overrides alone. A manager editing the global reads it raw, and so does a
 * client that asks with `?merge=false` — the weekly English sync does.
 */

import type { Payload, PayloadRequest } from 'payload'

import { sanitizeSelectParam, type GlobalAfterReadHook, type GlobalConfig } from 'payload'

import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { isLivePreviewRequest } from '@/lib/utilities/previewSecret'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

import { collectTranslationLeaves, type CatalogSchema, type TranslationLeaf } from './catalog'
import { isEnglish } from './machineFiles'
import { machineFileFor } from './machineText'
import { resolveDocument, selectIncludes, type TranslationLayers } from './resolve'

type Doc = Record<string, unknown>

function isRecord(value: unknown): value is Doc {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** `req.context` key marking a read that wants storage as it is. */
const RAW = 'translations:raw'

/**
 * The same request, reading storage as it is. Built on `localeIsolatedReq`,
 * which owns why a nested read at another locale needs a copy of the request.
 */
export function rawTranslationsReq(req: PayloadRequest): PayloadRequest {
  const isolated = localeIsolatedReq(req)
  return { ...isolated, context: { ...isolated.context, [RAW]: true } }
}

const LEAVES = new WeakMap<object, TranslationLeaf[]>()

/**
 * The `custom` a translations global carries: its schema, so a reader finds it
 * by slug, and `resolvesPublishState`, which takes it out of the access
 * layer's published-only clause for clients (`resolveTranslationsHook`).
 */
export function translationsCustom(schema: CatalogSchema): {
  translationsSchema: CatalogSchema
  resolvesPublishState: true
} {
  return { translationsSchema: schema, resolvesPublishState: true }
}

export function leavesOfConfig(
  global: Pick<GlobalConfig, 'custom' | 'slug'> | undefined,
): TranslationLeaf[] {
  const schema = (global?.custom as { translationsSchema?: CatalogSchema } | undefined)
    ?.translationsSchema
  if (!schema) throw new Error(`"${global?.slug}" declares no translations schema`)
  let leaves = LEAVES.get(schema)
  if (!leaves) {
    leaves = collectTranslationLeaves(schema)
    LEAVES.set(schema, leaves)
  }
  return leaves
}

/** Every key a translations global declares, read off the booted config. */
export function translationLeavesOf(payload: Payload, slug: string): TranslationLeaf[] {
  return leavesOfConfig(payload.config.globals.find((g) => g.slug === slug))
}

export interface ReadContext {
  payload: Payload
  /** Forwarded so the reads join the caller's transaction and share its memo. */
  req?: PayloadRequest
}

/**
 * One locale's stored values, or `null` when none may be served: outside a
 * draft read, only a locale whose own `_status` is published releases them.
 */
async function storedValues(
  { payload, req }: ReadContext,
  slug: string,
  locale: string,
  draft: boolean,
): Promise<Doc | null> {
  const load = async () => {
    const doc = await payload.findGlobal({
      slug: slug as Parameters<Payload['findGlobal']>[0]['slug'],
      locale: locale as never,
      // Payload's own fallback substitutes English per field, which would
      // pass English off as this locale's override.
      fallbackLocale: false,
      depth: 0,
      draft,
      overrideAccess: true,
      ...(req ? { req: rawTranslationsReq(req) } : { context: { [RAW]: true } }),
    })
    if (!isRecord(doc)) return null
    return draft || doc._status === 'published' ? doc : null
  }
  return req ? memoizeOnRequest(req, `translations:${slug}:${locale}:${draft}`, load) : load()
}

export interface ReadOptions {
  /** Read each locale's latest draft rather than what it published. */
  draft?: boolean
  /** Fill what the locale's own layers leave from English. Default true. */
  english?: boolean
}

/** The layers a reader of `locale` sees, loaded. */
export async function translationLayers(
  context: ReadContext,
  slug: string,
  locale: string,
  { draft = false, english = true }: ReadOptions = {},
): Promise<TranslationLayers> {
  const [override, englishOverride] = await Promise.all([
    storedValues(context, slug, locale, draft),
    english && locale !== DEFAULT_LOCALE
      ? storedValues(context, slug, DEFAULT_LOCALE, draft)
      : Promise.resolve(null),
  ])
  return {
    override,
    machine: isEnglish(locale) ? undefined : machineFileFor(slug, locale),
    englishOverride: locale === DEFAULT_LOCALE ? override : englishOverride,
    english,
  }
}

/** A translations global in one locale, every declared key filled. */
export async function readTranslations(
  context: ReadContext,
  slug: string,
  locale: string,
  options: ReadOptions = {},
): Promise<Doc> {
  const leaves = translationLeavesOf(context.payload, slug)
  return resolveDocument(leaves, await translationLayers(context, slug, locale, options))
}

/**
 * What code alone supplies for a locale — its machine translation over the
 * schema's English. The answer when storage cannot be read, and the floor a
 * stored value equal to it adds nothing to.
 */
export function codeTranslations(payload: Payload, slug: string, locale: string): Doc {
  return resolveDocument(translationLeavesOf(payload, slug), {
    override: null,
    machine: isEnglish(locale) ? undefined : machineFileFor(slug, locale),
    englishOverride: null,
    english: true,
  })
}

function isClientRead(req: PayloadRequest | undefined): req is PayloadRequest {
  if (!req || req.context?.[RAW] === true) return false
  if (req.user?.collection !== 'clients') return false
  return typeof req.locale === 'string' && isValidLocale(req.locale)
}

/** What a client sees when storage cannot be read: code's layers, or with `?merge=false` nothing. */
function codeLayers(slug: string, locale: string, merge: boolean): TranslationLayers {
  return {
    override: null,
    machine: merge && !isEnglish(locale) ? machineFileFor(slug, locale) : undefined,
    englishOverride: null,
    english: merge,
  }
}

/**
 * Every translations global's `afterRead`: an API client gets each key it
 * selected filled from its layers, and with `?merge=false` the locale's
 * published overrides alone. A manager reads storage as it is — the admin must
 * show what an editor actually typed.
 *
 * ⚠ **This hook is the client's publish gate**, not the access layer: these
 * globals declare `resolvesPublishState`, so a client's read reaches here
 * however its locale is published (a locale nobody published still has
 * machine text to serve). Every client answer is therefore rebuilt from the
 * schema and published layers, never passed through from `doc`, which may
 * hold an unpublished locale's values or a `?draft=true` version. Never
 * throws: a failed read logs and serves code alone.
 */
export const resolveTranslationsHook: GlobalAfterReadHook = async ({ doc, global, req }) => {
  if (!isRecord(doc) || !isClientRead(req)) return doc
  const locale = req.locale!
  const merge = req.query?.merge !== 'false'
  const select = sanitizeSelectParam(req.query?.select as never)
  const selects = (path: string[]) => selectIncludes(select, path)
  const leaves = leavesOfConfig(global)
  try {
    const draft = req.query?.draft === 'true' && isLivePreviewRequest(req)
    const layers = await translationLayers({ payload: req.payload, req }, global.slug, locale, {
      draft,
      english: merge,
    })
    const shown = merge
      ? layers
      : { ...codeLayers(global.slug, locale, false), override: layers.override }
    return { ...doc, ...resolveDocument(leaves, shown, selects) }
  } catch (error) {
    req.payload.logger.warn(
      { err: error, global: global.slug, locale },
      'Translations could not be read; serving code alone',
    )
    return { ...doc, ...resolveDocument(leaves, codeLayers(global.slug, locale, merge), selects) }
  }
}
