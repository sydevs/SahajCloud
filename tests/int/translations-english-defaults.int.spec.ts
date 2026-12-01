/**
 * `reconcileEnglishDefaults` against a real database.
 *
 * This is the half of the mechanism a unit spec cannot reach: every guard is
 * SQL, over a global's localized table and its version table. It replaced a
 * hand-written data migration per key (#1218) and now replaces the rest of them
 * (#1317) — a site owns the keys it reads, so a key change arrives as a sync
 * commit with no migration beside it, and the boot applies it from the
 * declaration alone.
 *
 * The version row is not an extra: `updateGlobal` loads the document it is
 * about to write from the `latest: true` version, so a key written only to the
 * main row is deleted again by the next ordinary save. The last case holds that.
 *
 * ⚠ **Every case declares its own schema, over a real column.** The shipped
 * schemas are synced copies of what SahajAtlasWeb and WeMeditateWeb declare, so
 * a case driven by one would change meaning on a sync commit — and the five
 * steps need a declaration this file controls: a key present then absent, a
 * `renamedFrom`, a plural family, a default that changes between two runs.
 * `blocks.general` on `wm-web-translations` is the column they all write to,
 * and its six keys are real, so `updateGlobal` can seed them.
 *
 * ⚠ **The cases share `payload.kv`, deliberately.** The sweep records what it
 * removes and the restore reads that record back, so those two cases are one
 * mechanism observed twice and run in order.
 */

import type { Payload } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  reconcileEnglishDefaults,
  type DefaultsSchema,
  type TranslationsTarget,
} from '@/lib/translations/englishDefaults'
import type { LeafProp } from '@/lib/translations/schemaWalker'

import { createTestEnvironment } from '../utils/testHelpers'

const SLUG = 'wm-web-translations'

/** A target declaring exactly `general` under `blocks`, and nothing else. */
function target(general: Record<string, LeafProp>): TranslationsTarget {
  const schema: DefaultsSchema = {
    properties: {
      blocks: {
        type: 'object',
        properties: { general: { type: 'object', properties: general } },
      },
    },
  }
  return { slug: SLUG, schema }
}

describe('reconcileEnglishDefaults', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup
  })

  afterAll(async () => {
    await cleanup()
  })

  /** The `blocks.general` blob as one locale holds it. */
  async function blocksGeneral(locale: 'en' | 'fr'): Promise<Record<string, unknown>> {
    const doc = await payload.findGlobal({ slug: SLUG, locale, fallbackLocale: false, depth: 0 })
    const blocks = (doc as { blocks?: { general?: Record<string, unknown> } }).blocks
    return blocks?.general ?? {}
  }

  async function writeBlocksGeneral(
    locale: 'en' | 'fr',
    general: Record<string, string>,
  ): Promise<void> {
    await payload.updateGlobal({ slug: SLUG, locale, data: { blocks: { general } } })
  }

  describe('additions', () => {
    it('adds a declared key English does not hold, keeping the keys beside it', async () => {
      await writeBlocksGeneral('en', { hours: 'Hours' })
      expect(await blocksGeneral('en')).not.toHaveProperty('chakras')

      await reconcileEnglishDefaults(payload, [
        target({
          hours: { type: 'string' },
          chakras: { type: 'string', default: 'Chakras' },
        }),
      ])

      expect(await blocksGeneral('en')).toEqual({ hours: 'Hours', chakras: 'Chakras' })
    })

    it('leaves a stored value alone, however often it runs', async () => {
      await writeBlocksGeneral('en', { hours: 'Hours', chakras: 'Older Wisdom' })
      const only = [
        target({ hours: { type: 'string' }, chakras: { type: 'string', default: 'Chakras' } }),
      ]

      await reconcileEnglishDefaults(payload, only)
      await reconcileEnglishDefaults(payload, only)

      expect((await blocksGeneral('en')).chakras).toBe('Older Wisdom')
    })

    // A default is English copy, not a translation. Every other locale resolves
    // through `clientEnglishFallback` instead.
    it('writes nothing into another locale', async () => {
      await writeBlocksGeneral('fr', { hours: 'Heures' })

      await reconcileEnglishDefaults(payload, [
        target({ hours: { type: 'string' }, chakras: { type: 'string', default: 'Chakras' } }),
      ])

      expect(await blocksGeneral('fr')).toEqual({ hours: 'Heures' })
    })

    // An absent plural key's English is a family. The producer schemas declare
    // it per CLDR form, and each form is its own stored key.
    it('fills an absent plural key from its declared forms', async () => {
      await writeBlocksGeneral('en', { hours: 'Hours' })

      await reconcileEnglishDefaults(payload, [
        target({
          hours: { type: 'string' },
          minutes: {
            type: 'string',
            plural: true,
            default: { one: '%{count} minute', other: '%{count} minutes' },
          },
        }),
      ])

      const stored = await blocksGeneral('en')
      expect(stored.minutes_one).toBe('%{count} minute')
      expect(stored.minutes_other).toBe('%{count} minutes')
    })
  })

  describe('removals', () => {
    // The sweep is not housekeeping. Every leaf group declares
    // `additionalProperties: false`, so a key the schema dropped but the column
    // still holds makes the global refuse every later save, against a tab
    // nobody opened (`src/globals/AGENTS.md`).
    it('sweeps a stored key the schema no longer declares, in every locale', async () => {
      await writeBlocksGeneral('en', { hours: 'Hours', seconds: 'Seconds' })
      await writeBlocksGeneral('fr', { hours: 'Heures', seconds: 'Secondes' })

      await reconcileEnglishDefaults(payload, [target({ hours: { type: 'string' } })])

      expect(await blocksGeneral('en')).not.toHaveProperty('seconds')
      expect(await blocksGeneral('fr')).not.toHaveProperty('seconds')
    })

    it('leaves the global saveable after a sweep', async () => {
      await expect(writeBlocksGeneral('en', { hours: 'Hours Again' })).resolves.toBeUndefined()
    })

    // The sweep above recorded what it removed, which is the whole reason it
    // records before deleting: a site PR that re-declares its keys loses no
    // translation. SahajAtlasWeb#466 is the first real case.
    it('restores a swept key, with every locale’s recorded words', async () => {
      await reconcileEnglishDefaults(payload, [
        target({
          hours: { type: 'string' },
          // The recorded words must win over this, or a restore would hand
          // every locale the English default instead of its own translation.
          seconds: { type: 'string', default: 'Seconds' },
        }),
      ])

      expect((await blocksGeneral('en')).seconds).toBe('Seconds')
      expect((await blocksGeneral('fr')).seconds).toBe('Secondes')
    })
  })

  describe('renames', () => {
    // This replaces the copy-translations migrations. Without it a rename is a
    // removal and an addition: the old key's translations are swept and the new
    // key renders English in every locale until somebody re-translates it.
    it('takes the old key’s words in every locale', async () => {
      await writeBlocksGeneral('en', { channels: 'Channels' })
      await writeBlocksGeneral('fr', { channels: 'Canaux' })

      await reconcileEnglishDefaults(payload, [
        target({
          learn_more: {
            type: 'string',
            default: 'Learn More',
            renamedFrom: 'blocks.general.channels',
          },
        }),
      ])

      expect((await blocksGeneral('en')).learn_more).toBe('Channels')
      expect((await blocksGeneral('fr')).learn_more).toBe('Canaux')
    })
  })

  describe('rewordings', () => {
    // A default lands only where nothing is stored, so a reworded one could
    // never reach a key a previous boot already filled — which is why every
    // rewording used to need its own data migration.
    it('replaces English that still holds the default a boot wrote', async () => {
      await writeBlocksGeneral('en', {})
      await reconcileEnglishDefaults(payload, [
        target({ minutes: { type: 'string', default: 'Minutes' } }),
      ])
      expect((await blocksGeneral('en')).minutes).toBe('Minutes')

      await reconcileEnglishDefaults(payload, [
        target({ minutes: { type: 'string', default: 'Minutes elapsed' } }),
      ])

      expect((await blocksGeneral('en')).minutes).toBe('Minutes elapsed')
    })

    it('leaves English an editor changed, and every other locale, alone', async () => {
      await writeBlocksGeneral('en', { minutes: 'Minutes by hand' })
      await writeBlocksGeneral('fr', { minutes: 'Minutes écoulées' })

      await reconcileEnglishDefaults(payload, [
        target({ minutes: { type: 'string', default: 'Minutes rewritten again' } }),
      ])

      expect((await blocksGeneral('en')).minutes).toBe('Minutes by hand')
      expect((await blocksGeneral('fr')).minutes).toBe('Minutes écoulées')
    })
  })

  describe('the whole pass', () => {
    it('changes nothing on a second run', async () => {
      const declared = [
        target({
          hours: { type: 'string', default: 'Hours' },
          chakras: { type: 'string', default: 'Chakras' },
        }),
      ]
      await reconcileEnglishDefaults(payload, declared)
      const first = await blocksGeneral('en')

      await reconcileEnglishDefaults(payload, declared)

      expect(await blocksGeneral('en')).toEqual(first)
    })

    // The version half. A key written only to the main row survives until the
    // next save of the global reloads the document from the version row.
    it('survives the next ordinary save of the global', async () => {
      await writeBlocksGeneral('en', { hours: 'Hours' })
      await reconcileEnglishDefaults(payload, [
        target({ hours: { type: 'string' }, chakras: { type: 'string', default: 'Chakras' } }),
      ])

      await payload.updateGlobal({
        slug: SLUG,
        locale: 'en',
        data: { navigation: { about_meditation: 'About Meditation' } },
      })

      expect((await blocksGeneral('en')).chakras).toBe('Chakras')
    })
  })
})
