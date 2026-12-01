/**
 * The sweep `20261126_230014_atlas_drop_event_worded_keys`.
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

import { RETIRED, up } from '@/migrations/20261126_230014_atlas_drop_event_worded_keys'

import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

const SLUG = 'sy-atlas-translations'
const FULL = 'This class is full'

describe('atlas translations: the retired event-worded keys', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup

    // Through the API first, so the row and its version row exist at all.
    await payload.updateGlobal({ slug: SLUG, data: { event: { display: { class_full: FULL } } } })
    // Then the retired keys, raw, underneath the validator.
    await withSchema(payload, async (tx) => {
      for (const [group, keys] of Object.entries(RETIRED)) {
        const patch = JSON.stringify(Object.fromEntries(keys.map((key) => [key, 'Old copy'])))
        const col = sql.identifier(group)
        const versionCol = sql.identifier(`version_${group}`)
        await tx.execute(sql`
          UPDATE "sy_atlas_translations_locales"
            SET ${col} = coalesce(${col}, '{}'::jsonb) || ${patch}::jsonb`)
        await tx.execute(sql`
          UPDATE "_sy_atlas_translations_v_locales"
            SET ${versionCol} = coalesce(${versionCol}, '{}'::jsonb) || ${patch}::jsonb`)
      }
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
    expect(stored.event?.display).toEqual({ class_full: FULL })
    expect(stored.common?.errors ?? {}).not.toHaveProperty('no_events')
    expect(stored.search?.results ?? {}).not.toHaveProperty('no_nearby')
    expect(stored.filters?.chrome ?? {}).not.toHaveProperty('no_results')
  })
})
