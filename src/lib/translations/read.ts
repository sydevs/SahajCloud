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

import {
  collectTranslationLeaves,
  isRecord,
  type TranslationsSchema,
  type Doc,
  type TranslationLeaf,
} from './catalog'
import { machineFileFor } from './machineText'
import { resolveDocument, selectIncludes, type TranslationLayers } from './resolve'

const LEAVES = new WeakMap<object, TranslationLeaf[]>()

/**
 * The `custom` a translations global carries: its schema, so a reader finds it
 * by slug, and `resolvesPublishState`, which takes it out of the access
 * layer's published-only clause for clients (`resolveTranslationsHook`).
 */
export function translationsCustom(schema: TranslationsSchema): {
  translationsSchema: TranslationsSchema
  resolvesPublishState: true
} {
  return { translationsSchema: schema, resolvesPublishState: true }
}

export function leavesOfConfig(
  global: Pick<GlobalConfig, 'custom' | 'slug'> | undefined,
): TranslationLeaf[] {
  const schema = (global?.custom as { translationsSchema?: TranslationsSchema } | undefined)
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
      // What tells `resolveTranslationsHook` this read is ours and wants storage as it is.
      overrideAccess: true,
      ...(req ? { req: localeIsolatedReq(req) } : {}),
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

/** English's stored overrides, the layer every other locale falls back to. */
export function englishOverrides(
  context: ReadContext,
  slug: string,
  { draft = false }: Pick<ReadOptions, 'draft'> = {},
): Promise<Doc | null> {
  return storedValues(context, slug, DEFAULT_LOCALE, draft)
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
      ? englishOverrides(context, slug, { draft })
      : Promise.resolve(null),
  ])
  return {
    override,
    machine: machineFileFor(slug, locale),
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
    machine: machineFileFor(slug, locale),
    englishOverride: null,
    english: true,
  })
}

/** What a client sees when storage cannot be read: code's layers, or with `?merge=false` nothing. */
function codeLayers(slug: string, locale: string, merge: boolean): TranslationLayers {
  return {
    override: null,
    machine: merge ? machineFileFor(slug, locale) : undefined,
    englishOverride: null,
    english: merge,
  }
}

/** All a client answer keeps of the document Payload read: its identity, never its content. */
const META_KEYS = ['id', 'globalType', 'createdAt', 'updatedAt']

const metaOf = (doc: Doc): Doc =>
  Object.fromEntries(META_KEYS.filter((key) => key in doc).map((key) => [key, doc[key]]))

/**
 * Every translations global's `afterRead`: an API client gets each key it
 * selected filled from its layers, and with `?merge=false` the locale's
 * published overrides alone. A manager, and this server's own reads
 * (`overrideAccess`), get storage as it is — the admin must show what an
 * editor actually typed.
 *
 * ⚠ **This hook is the client's publish gate**, not the access layer: these
 * globals declare `resolvesPublishState`, so a client's read reaches here
 * however its locale is published (a locale nobody published still has
 * machine text to serve). So anyone else's answer is rebuilt from the schema
 * and published layers, never passed through from `doc`, which may hold an
 * unpublished locale's values or a `?draft=true` version — and a read naming
 * no single locale (`?locale=all`) gets no copy at all. Never throws: a failed
 * read logs and serves code alone.
 */
export const resolveTranslationsHook: GlobalAfterReadHook = async ({
  doc,
  global,
  overrideAccess,
  req,
}) => {
  if (!isRecord(doc) || overrideAccess || req.user?.collection === 'managers') return doc
  const locale = req.locale
  if (typeof locale !== 'string' || !isValidLocale(locale)) return metaOf(doc)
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
    return { ...metaOf(doc), ...resolveDocument(leaves, shown, selects) }
  } catch (error) {
    req.payload.logger.warn(
      { err: error, global: global.slug, locale },
      'Translations could not be read; serving code alone',
    )
    return {
      ...metaOf(doc),
      ...resolveDocument(leaves, codeLayers(global.slug, locale, merge), selects),
    }
  }
}
