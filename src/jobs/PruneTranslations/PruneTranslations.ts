import type { Payload, PayloadRequest, TaskConfig } from 'payload'

import { isDeepStrictEqual } from 'node:util'

import { DEFAULT_LOCALE } from '@/lib/locales'
import { canonicalText, storedValue, translationFieldNames } from '@/lib/translations/catalog'
import {
  machineLocales,
  TRANSLATIONS_SLUGS,
  type TranslationsSlug,
} from '@/lib/translations/machineFiles'
import { machineFileFor } from '@/lib/translations/machineText'
import { rawTranslationsReq, translationLeavesOf } from '@/lib/translations/read'
import { REVIEW_FIELD } from '@/lib/translations/review'
import { codeValueFor, onlyDeltas } from '@/lib/translations/save'

type Doc = Record<string, unknown>

async function readRaw(
  req: PayloadRequest,
  slug: TranslationsSlug,
  locale: string,
  draft: boolean,
): Promise<Doc> {
  return (await req.payload.findGlobal({
    slug,
    locale: locale as never,
    fallbackLocale: false,
    depth: 0,
    draft,
    overrideAccess: true,
    req: rawTranslationsReq(req),
  })) as unknown as Doc
}

const pick = (doc: Doc, fields: string[]): Doc =>
  Object.fromEntries(fields.map((field) => [field, doc[field]]))

/**
 * Republish every published locale whose stored text now repeats what code
 * supplies, so storage keeps holding deltas only. A save already drops such a
 * value; this catches the ones a machine file or a schema `default` came to
 * match after they were stored. The save hook (`storeTranslationDeltas`) does
 * the dropping, and keeps each key's review mark, since a reader's text does
 * not change.
 *
 * CADENCE: daily at 05:00 UTC on the hourly `nightly` autoRun.
 *
 * ⚠ **A global with any unpublished draft is left alone.** Publishing one
 * locale rewrites the whole global from its published copy plus that locale,
 * which would bury another locale's pending draft under a newer version.
 */
export const PruneTranslations: TaskConfig<'pruneTranslations'> = {
  slug: 'pruneTranslations',
  label: 'Prune Translations',
  retries: 1,
  concurrency: { key: () => 'pruneTranslations', exclusive: true },
  outputSchema: [
    { name: 'pruned', type: 'number', required: true },
    { name: 'skipped', type: 'number', required: true },
  ],
  schedule: [{ cron: '0 5 * * *', queue: 'nightly' }],
  handler: async ({ req }) => {
    let pruned = 0
    let skipped = 0
    for (const slug of TRANSLATIONS_SLUGS) {
      const outcome = await pruneGlobal(req, slug)
      pruned += outcome.pruned
      if (outcome.skipped) skipped += 1
    }
    const output = { pruned, skipped }
    req.payload.logger.info({ msg: 'PruneTranslations complete', ...output })
    return { output }
  },
}

/** One global's prune: the locales republished, or `skipped` when a draft is pending. */
export async function pruneGlobal(
  req: PayloadRequest,
  slug: TranslationsSlug,
): Promise<{ pruned: number; skipped: boolean }> {
  const payload: Payload = req.payload
  const leaves = translationLeavesOf(payload, slug)
  const fields = [...translationFieldNames(leaves), REVIEW_FIELD]

  const [latest, published] = await Promise.all([
    readRaw(req, slug, 'all', true),
    readRaw(req, slug, 'all', false),
  ])
  if (!isDeepStrictEqual(pick(latest, fields), pick(published, fields))) {
    payload.logger.info({ msg: 'PruneTranslations skipped: a draft is pending', slug })
    return { pruned: 0, skipped: true }
  }

  let pruned = 0
  // English first: every other locale's save reads it for its review marks.
  for (const locale of [DEFAULT_LOCALE, ...machineLocales()]) {
    const doc = await readRaw(req, slug, locale, false)
    if (doc._status !== 'published') continue
    const machine = locale === DEFAULT_LOCALE ? undefined : machineFileFor(slug, locale)
    const lean = onlyDeltas(leaves, doc, (l) => codeValueFor(l, locale, machine))
    const redundant = leaves.some(
      (l) => canonicalText(l, storedValue(doc, l)) !== canonicalText(l, storedValue(lean, l)),
    )
    if (!redundant) continue
    await payload.updateGlobal({
      slug,
      locale: locale as never,
      publishSpecificLocale: locale as never,
      data: { ...pick(doc, fields), _status: 'published' } as never,
      depth: 0,
      overrideAccess: true,
      req: rawTranslationsReq(req),
    })
    pruned += 1
  }
  return { pruned, skipped: false }
}
