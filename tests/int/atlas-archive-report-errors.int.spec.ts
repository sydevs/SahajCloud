/**
 * `20261201_010000_atlas_archive_report_errors`, the one migration in this
 * change whose failure is silent.
 *
 * SahajAtlasWeb renamed seven keys out of `common.report_errors`, and the same
 * deploy drops that column. The boot reconciliation carries a renamed key's
 * translations across, but it runs in `onInit` — after the migrations — so the
 * column it would read is already gone. This migration records the words while
 * the column still exists; nothing downstream can tell afterwards whether it
 * ran, because a missing translation reads exactly like one nobody wrote.
 *
 * ⚠ **The column has to be created here.** Every lane builds its schema with
 * `push` from the current config, which no longer declares that group — so the
 * state this migration exists for cannot occur in a test database unless the
 * spec puts it there. Production reaches it by holding the column already.
 */

import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { TRANSLATIONS_TARGETS } from '@/globals'
import { reconcileEnglishDefaults } from '@/lib/translations/englishDefaults'
import { up } from '@/migrations/20261201_010000_atlas_archive_report_errors'

import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

const KV_KEY = 'translations:archive:sy-atlas-translations'

describe('atlas translations: archiving the renamed-away report_errors keys', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup

    // The row and its version row first, so both locales exist at all.
    await payload.updateGlobal({
      slug: 'sy-atlas-translations',
      locale: 'en',
      data: { common: { errors: { unavailable: 'Not right now.' } } },
    })
    await payload.updateGlobal({
      slug: 'sy-atlas-translations',
      locale: 'fr',
      data: { common: { errors: { unavailable: 'Pas maintenant.' } } },
    })

    await withSchema(payload, async (tx) => {
      await tx.execute(
        sql`ALTER TABLE "sy_atlas_translations_locales" ADD COLUMN "common_report_errors" jsonb`,
      )
      const english = JSON.stringify({
        email: 'Enter a valid email address.',
        message: 'Say a little more.',
        unrelated: 'Nothing renamed this one.',
      })
      const french = JSON.stringify({
        email: 'Saisissez une adresse e-mail valide.',
        message: 'Précisez un peu plus.',
      })
      await tx.execute(sql`
        UPDATE "sy_atlas_translations_locales"
           SET "common_report_errors" = ${english}::jsonb
         WHERE "_locale" = 'en'`)
      await tx.execute(sql`
        UPDATE "sy_atlas_translations_locales"
           SET "common_report_errors" = ${french}::jsonb
         WHERE "_locale" = 'fr'`)

      await up({ db: tx, payload, req: {} } as unknown as Parameters<typeof up>[0])
    })
  })

  afterAll(async () => {
    await cleanup()
  })

  async function archive(): Promise<Record<string, Record<string, string>>> {
    const stored = await payload.kv.get<{ swept?: Record<string, Record<string, string>> }>(KV_KEY)
    return stored?.swept ?? {}
  }

  it('records every locale’s words for a renamed-away key', async () => {
    expect((await archive())['common_report_errors.email']).toEqual({
      en: 'Enter a valid email address.',
      fr: 'Saisissez une adresse e-mail valide.',
    })
  })

  // Named keys only. A key nothing declares any more has no reader to restore
  // it to, so an entry for one would never be read.
  it('leaves a key no rename names out of the archive', async () => {
    expect(await archive()).not.toHaveProperty('common_report_errors.unrelated')
  })

  // The point of the whole migration: the rename reads this after the DDL has
  // dropped the column the words came from.
  it('hands the words to the rename, which fills the new column', async () => {
    await reconcileEnglishDefaults(payload, TRANSLATIONS_TARGETS)

    const fr = await payload.findGlobal({
      slug: 'sy-atlas-translations',
      locale: 'fr',
      fallbackLocale: false,
      depth: 0,
    })
    const errors = (fr as { common?: { form_errors?: Record<string, unknown> } }).common
      ?.form_errors
    expect(errors?.email).toBe('Saisissez une adresse e-mail valide.')
  })
})
