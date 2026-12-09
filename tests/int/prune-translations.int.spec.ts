/**
 * `pruneGlobal`: republishing a locale whose stored text came to repeat what
 * code supplies. The save hook does the dropping and keeps the review mark; the
 * job decides which globals and locales to republish, and leaves one with a
 * pending draft alone.
 *
 * A redundant value is made by storing an override, then setting the machine
 * text to equal it — the committed machine file object, restored afterwards —
 * since the save hook would refuse to store one equal from the start.
 */
import type { Payload } from 'payload'

import { createLocalReq } from 'payload'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'

import widgetSchema from '@/globals/SahajAtlasTranslations/widget.schema.json' with { type: 'json' }
import { pruneGlobal } from '@/jobs/PruneTranslations/PruneTranslations'
import { machineFileFor } from '@/lib/translations/availableLocales'
import { type TranslationsSchema, type Doc, type TranslationLeaf } from '@/lib/translations/catalog'
import { reviewMark } from '@/lib/translations/review'

import { createTestEnvironment } from '../utils/testHelpers'
import { dataFor, siblingStringKeys, valueIn, type StringLeaf } from '../utils/translationLeaves'

const SLUG = 'sy-atlas-translations'
const LOCALE = 'de'

const [A, B] = siblingStringKeys(widgetSchema as TranslationsSchema)

describe('pruneGlobal', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  const restore: (() => void)[] = []

  const read = (draft = false) =>
    payload.findGlobal({
      slug: SLUG,
      locale: LOCALE,
      fallbackLocale: false,
      depth: 0,
      draft,
      overrideAccess: true,
    }) as unknown as Promise<Doc & { _status?: string; review?: Record<string, unknown> }>

  const run = async () => pruneGlobal(await createLocalReq({}, payload), SLUG)

  /** Make `value` the machine text of `l`, until `afterEach`. */
  function machineSays(l: TranslationLeaf, value: string) {
    const strings = machineFileFor(SLUG, LOCALE)!.strings
    const before = strings[l.path]
    strings[l.path] = value
    restore.push(() => {
      strings[l.path] = before!
    })
  }

  /** Publish `value` as the admin does: with every mark, its own one marked reviewed. */
  async function publishOverride(l: StringLeaf, value: string) {
    const review = { ...(await read()).review, [l.path]: reviewMark(l.english, value) }
    await payload.updateGlobal({
      slug: SLUG,
      locale: LOCALE,
      publishSpecificLocale: LOCALE,
      data: { _status: 'published', ...dataFor(l, value), review } as never,
      overrideAccess: true,
    })
  }

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    for (const locale of ['en', LOCALE] as const) {
      await payload.updateGlobal({
        slug: SLUG,
        locale,
        publishSpecificLocale: locale,
        data: { _status: 'published' } as never,
        overrideAccess: true,
      })
    }
  })

  afterEach(() => {
    while (restore.length > 0) restore.pop()!()
  })

  afterAll(async () => {
    await cleanup()
  })

  it('drops a stored value that now equals the machine text, keeping it published and marked', async () => {
    await publishOverride(A, 'Stored by an editor')
    const marked = (await read()).review?.[A.path]
    expect(marked).toEqual(reviewMark(A.english, 'Stored by an editor'))

    machineSays(A, 'Stored by an editor')
    const outcome = await run()

    expect(outcome.skipped).toBe(false)
    expect(outcome.pruned).toBeGreaterThanOrEqual(1)
    const after = await read()
    expect(valueIn(after, A)).toBeUndefined()
    expect(after._status).toBe('published')
    expect(after.review?.[A.path]).toEqual(marked)
  })

  it('republishes nothing when no stored value repeats code', async () => {
    await publishOverride(A, 'Stored by an editor')
    const outcome = await run()
    expect(outcome).toEqual({ pruned: 0, skipped: false })
    expect(valueIn(await read(), A)).toBe('Stored by an editor')
  })

  it('leaves a global with a pending draft alone', async () => {
    await publishOverride(A, 'Stored by an editor')
    await payload.updateGlobal({
      slug: SLUG,
      locale: LOCALE,
      draft: true,
      data: { _status: 'draft', ...dataFor(B, 'An unpublished change') } as never,
      overrideAccess: true,
    })
    machineSays(A, 'Stored by an editor')

    const outcome = await run()

    expect(outcome).toEqual({ pruned: 0, skipped: true })
    expect(valueIn(await read(), A)).toBe('Stored by an editor')
    expect(valueIn(await read(true), B)).toBe('An unpublished change')
  })
})
