/**
 * The #1286 sweep: `20261126_224500_atlas_drop_filter_labels`.
 *
 * ⚠ **This migration no longer answers anything, and the cases say so.** It was
 * written because a stored key the schema had retired made the global refuse
 * every later save; #1317 opened the validated shape instead
 * (`src/fields/translationsField.ts`), so the refusal is gone and the sweep is
 * tidying. What is still worth holding is that the frozen statements run against
 * today's schema, and that `filters.days.label` — which SahajAtlasWeb declares
 * again — comes back through the boot reconciliation rather than through here.
 */
import type { MigrateUpArgs } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { TRANSLATIONS_TARGETS } from '@/globals'
import { reconcileEnglishDefaults } from '@/lib/translations/englishDefaults'
import { up } from '@/migrations/20261126_224500_atlas_drop_filter_labels'

import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

const SLUG = 'sy-atlas-translations'
const ALL = 'All languages'

describe('atlas translations: the retired filters.days.label and filters.language.empty', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup

    // Through the API first, so the row and its version row exist at all. `all`
    // is a sibling in one of the two groups, and survives the sweep.
    await payload.updateGlobal({ slug: SLUG, data: { filters: { language: { all: ALL } } } })
    // Then the retired keys, raw, underneath the validator.
    const days = JSON.stringify({ label: 'Day of week' })
    const language = JSON.stringify({ empty: 'No languages available' })
    await withSchema(payload, async (tx) => {
      await tx.execute(sql`
        UPDATE "sy_atlas_translations_locales"
          SET "filters_days" = coalesce("filters_days", '{}'::jsonb) || ${days}::jsonb,
              "filters_language" = coalesce("filters_language", '{}'::jsonb) || ${language}::jsonb`)
      await tx.execute(sql`
        UPDATE "_sy_atlas_translations_v_locales"
          SET "version_filters_days" = coalesce("version_filters_days", '{}'::jsonb) || ${days}::jsonb,
              "version_filters_language" =
                coalesce("version_filters_language", '{}'::jsonb) || ${language}::jsonb`)
    })
  })

  afterAll(async () => {
    await cleanup()
  })

  const saveAnotherTab = () =>
    payload.updateGlobal({ slug: SLUG, data: { countries: { title: 'Countries' } } })

  // The defect this migration was written for. `filters.language.empty` is
  // declared nowhere, and the save names a tab that never held it.
  it('no longer refuses a save of another tab', async () => {
    await expect(saveAnotherTab()).resolves.toBeTruthy()
  })

  it('is swept by the migration, leaving the keys beside it in place', async () => {
    await withSchema(payload, (tx) => up({ db: tx, payload } as unknown as MigrateUpArgs))

    const stored = await payload.findGlobal({ slug: SLUG })
    expect(stored.filters?.language).not.toHaveProperty('empty')
    expect(stored.filters?.language?.all).toBe(ALL)
    expect(stored.filters?.days).not.toHaveProperty('label')
  })

  // The sweep took a key the schema declares, so the next boot puts it back
  // from the declaration. That is the mechanism, not a leak: the migration is
  // frozen and cannot know the key returned.
  it('gets the re-declared key back on the next boot', async () => {
    await reconcileEnglishDefaults(payload, TRANSLATIONS_TARGETS)

    const stored = await payload.findGlobal({ slug: SLUG, locale: 'en', fallbackLocale: false })
    expect(typeof stored.filters?.days?.label).toBe('string')
  })
})
