/**
 * The #1278 sweep: `20261125_230000_atlas_drop_captcha_blocked`.
 *
 * ⚠ **This migration no longer answers anything, and the cases say so.** It was
 * written because a stored key the schema had retired made the global refuse
 * every later save; #1317 opened the validated shape instead
 * (`src/fields/translationsField.ts`), so the refusal is gone and the sweep is
 * tidying. What is still worth holding is that the frozen statements run
 * against today's schema, inside `withSchema` so their unqualified table names
 * reach this suite's own schema.
 */
import type { MigrateUpArgs } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { up } from '@/migrations/20261125_230000_atlas_drop_captcha_blocked'

import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

const SLUG = 'sy-atlas-translations'
const UNAVAILABLE = 'This program can’t be joined right now.'
const RETIRED = 'The map can’t load here right now.'

describe('atlas translations: the retired common.errors.captcha_blocked key', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup

    // Through the API first, so the row and its version row exist at all.
    await payload.updateGlobal({
      slug: SLUG,
      data: { common: { errors: { unavailable: UNAVAILABLE } } },
    })
    // Then the retired key, raw, underneath the validator.
    const patch = JSON.stringify({ captcha_blocked: RETIRED })
    await withSchema(payload, async (tx) => {
      await tx.execute(sql`
        UPDATE "sy_atlas_translations_locales"
          SET "common_errors" = coalesce("common_errors", '{}'::jsonb) || ${patch}::jsonb`)
      await tx.execute(sql`
        UPDATE "_sy_atlas_translations_v_locales"
          SET "version_common_errors" =
            coalesce("version_common_errors", '{}'::jsonb) || ${patch}::jsonb`)
    })
  })

  afterAll(async () => {
    await cleanup()
  })

  const saveAnotherTab = () =>
    payload.updateGlobal({ slug: SLUG, data: { countries: { title: 'Countries' } } })

  // The defect this migration was written for, now answered by the open shape.
  it('no longer refuses a save of another tab', async () => {
    await expect(saveAnotherTab()).resolves.toBeTruthy()
  })

  it('is swept by the migration, leaving the other keys in place', async () => {
    await withSchema(payload, (tx) => up({ db: tx, payload } as unknown as MigrateUpArgs))

    const stored = await payload.findGlobal({ slug: SLUG })
    expect(stored.common?.errors).toEqual({ unavailable: UNAVAILABLE })
  })
})
