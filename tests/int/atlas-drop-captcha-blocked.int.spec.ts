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
 *
 * ⚠ **`common.errors` is retired itself now**, so the group is seeded and read
 * raw rather than through the API: the column outlives the declaration by a
 * deploy, and `addRetiredGroupColumns` supplies the one this lane no longer
 * builds.
 */
import type { MigrateUpArgs } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { up } from '@/migrations/20261125_230000_atlas_drop_captcha_blocked'

import { addRetiredGroupColumns, retiredGroupValue } from '../utils/retiredTranslationGroups'
import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

const SLUG = 'sy-atlas-translations'
const TABLE = 'sy_atlas_translations'
const GROUP = 'common_errors'
const UNAVAILABLE = 'This program can’t be joined right now.'
const RETIRED = 'The map can’t load here right now.'

describe('atlas translations: the retired common.errors.captcha_blocked key', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  /**
   * The whole retired group, raw, underneath the validator.
   *
   * ⚠ Per case, not once: a save rewrites the locales row, and a column no
   * field declares any more is not carried over — so seeding in `beforeAll`
   * would leave the sweep running against an empty group.
   */
  const seedRetiredGroup = () => {
    const patch = JSON.stringify({ unavailable: UNAVAILABLE, captcha_blocked: RETIRED })
    return withSchema(payload, async (tx) => {
      await tx.execute(sql`
        UPDATE "sy_atlas_translations_locales"
          SET "common_errors" = coalesce("common_errors", '{}'::jsonb) || ${patch}::jsonb`)
      await tx.execute(sql`
        UPDATE "_sy_atlas_translations_v_locales"
          SET "version_common_errors" =
            coalesce("version_common_errors", '{}'::jsonb) || ${patch}::jsonb`)
    })
  }

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup

    // Through the API first, so the row and its version row exist at all.
    await payload.updateGlobal({ slug: SLUG, data: { countries: { title: 'Countries' } } })
    await addRetiredGroupColumns(payload, TABLE, [GROUP])
  })

  beforeEach(async () => {
    await seedRetiredGroup()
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

    await expect(retiredGroupValue(payload, TABLE, GROUP)).resolves.toEqual({
      unavailable: UNAVAILABLE,
    })
  })
})
