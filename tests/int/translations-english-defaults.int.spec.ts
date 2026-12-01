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

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  reconcileEnglishDefaults,
  type DefaultsSchema,
  type TranslationsTarget,
} from '@/lib/translations/englishDefaults'
import type { LeafProp } from '@/lib/translations/schemaWalker'

import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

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

  /** The archive document, emptied, for a case that must own its record. */
  async function resetArchive(): Promise<void> {
    await payload.kv.delete(`translations:archive:${SLUG}`)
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

    // The version half of the sweep. A global's update loads the document it is
    // about to write from the `latest: true` version row, so a key left there
    // returns to the live column on the next save and refuses every save after
    // it. Only a direct read proves the row: an ordinary save can clean it up
    // on the way past, which makes an API-level assertion pass either way.
    it('sweeps the version rows too', async () => {
      const keys = await withSchema(payload, async (tx) => {
        const result = (await tx.execute(sql`
          SELECT jsonb_object_keys("version_blocks_general") AS key
            FROM "_wm_web_translations_v_locales"
           WHERE jsonb_typeof("version_blocks_general") = 'object'`)) as
          { rows?: Array<{ key: string }> } | Array<{ key: string }>
        const rows = Array.isArray(result) ? result : (result.rows ?? [])
        return rows.map((row) => row.key)
      })

      expect(keys).not.toContain('seconds')
      expect(keys.length).toBeGreaterThan(0)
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

    // ⚠ The record has to be durable before the first delete, not after the
    // last statement of the pass. It is the only copy of a translator's words
    // once the key is gone, `payload.config.ts` catches a throw from here, and
    // a boot that died in between would come up clean with the words lost.
    // This fails the pass right after its one read, which is where a dropped
    // connection would land.
    it('records the words before anything is deleted', async () => {
      await resetArchive()
      await writeBlocksGeneral('en', { hours: 'Hours', learn_more: 'Learn more' })
      await writeBlocksGeneral('fr', { hours: 'Heures', learn_more: 'En savoir plus' })

      let reads = 0
      const failing = {
        ...payload,
        db: {
          ...payload.db,
          drizzle: {
            execute: (query: unknown) => {
              reads += 1
              // The two reads the pass opens with: the table's real columns,
              // then every one of them. The throw lands where the first delete
              // would have been.
              if (reads <= 2) {
                return (
                  payload.db as unknown as { drizzle: { execute: (q: unknown) => unknown } }
                ).drizzle.execute(query)
              }
              throw new Error('connection lost')
            },
          },
        },
      } as unknown as Payload

      await expect(
        reconcileEnglishDefaults(failing, [target({ hours: { type: 'string' } })]),
      ).rejects.toThrow('connection lost')

      const archive = await payload.kv.get<{ swept?: Record<string, Record<string, string>> }>(
        `translations:archive:${SLUG}`,
      )
      expect(archive?.swept?.['blocks_general.learn_more']).toEqual({
        en: 'Learn more',
        fr: 'En savoir plus',
      })

      await resetArchive()
    })

    // ⚠ The record is not write-once. A restore writes these very words back,
    // so whatever the key holds at the next sweep is a rewording of them — and
    // keeping the first copy would return the stale words every time the key
    // came back, with the translator's edit gone and nothing saying so.
    it('records a rewording made after a restore', async () => {
      await resetArchive()
      await writeBlocksGeneral('fr', { hours: 'Heures', learn_more: 'En savoir plus' })

      const withLearnMore = target({ hours: { type: 'string' }, learn_more: { type: 'string' } })
      const withoutLearnMore = target({ hours: { type: 'string' } })

      await reconcileEnglishDefaults(payload, [withoutLearnMore])
      await reconcileEnglishDefaults(payload, [withLearnMore])
      expect((await blocksGeneral('fr')).learn_more).toBe('En savoir plus')

      await writeBlocksGeneral('fr', { hours: 'Heures', learn_more: 'En apprendre plus' })
      await reconcileEnglishDefaults(payload, [withoutLearnMore])
      await reconcileEnglishDefaults(payload, [withLearnMore])

      expect((await blocksGeneral('fr')).learn_more).toBe('En apprendre plus')

      await resetArchive()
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

    // The declared name is usually already stored, holding the English default
    // an earlier boot wrote — so a rename that only filled an absent value
    // would carry the other locales across and leave English reading the
    // default.
    //
    // ⚠ The ticket asks for the carried value to be recorded "so a reworded
    // default applies after it". It is deliberately not: the record holds the
    // declared default last applied, and recording the carried words there
    // would make the rewording undo the rename — in the same pass, and on every
    // boot after it, which criterion 7 forbids. The last two cases hold both
    // halves of that choice.
    it('replaces the English default a boot wrote, in every locale', async () => {
      // ⚠ This case owns its archive. The sweep records the first words it sees
      // and keeps them, so `seconds` already carries the removals block's
      // values — and reading those would make this case pass on the wrong ones.
      await resetArchive()

      // A boot fills the declared key from its default, and records that.
      await writeBlocksGeneral('en', {})
      await writeBlocksGeneral('fr', {})
      const declared = { minutes: { type: 'string' as const, default: 'Minutes' } }
      await reconcileEnglishDefaults(payload, [target(declared)])
      expect((await blocksGeneral('en')).minutes).toBe('Minutes')

      // The declaration now names an old key that carries real words.
      await payload.updateGlobal({
        slug: SLUG,
        locale: 'en',
        data: { blocks: { general: { minutes: 'Minutes', seconds: 'Seconds elapsed' } } },
      })
      await payload.updateGlobal({
        slug: SLUG,
        locale: 'fr',
        data: { blocks: { general: { seconds: 'Secondes écoulées' } } },
      })

      await reconcileEnglishDefaults(payload, [
        target({
          minutes: { type: 'string', default: 'Minutes', renamedFrom: 'blocks.general.seconds' },
        }),
      ])

      expect((await blocksGeneral('en')).minutes).toBe('Seconds elapsed')
      expect((await blocksGeneral('fr')).minutes).toBe('Secondes écoulées')
    })

    it('carries the words across once, and not again on the next boot', async () => {
      const declared = [
        target({
          minutes: { type: 'string', default: 'Minutes', renamedFrom: 'blocks.general.seconds' },
        }),
      ]
      await reconcileEnglishDefaults(payload, declared)

      expect((await blocksGeneral('en')).minutes).toBe('Seconds elapsed')
      expect((await blocksGeneral('fr')).minutes).toBe('Secondes écoulées')
    })

    // A carried translation is a translator's words, not a default this
    // function owns, so a later rewording of the declared English leaves it be.
    it('leaves a carried translation alone when the declared default changes', async () => {
      await reconcileEnglishDefaults(payload, [
        target({
          minutes: {
            type: 'string',
            default: 'Minutes, reworded',
            renamedFrom: 'blocks.general.seconds',
          },
        }),
      ])

      expect((await blocksGeneral('en')).minutes).toBe('Seconds elapsed')
      expect((await blocksGeneral('fr')).minutes).toBe('Secondes écoulées')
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

  // A whole leaf group a site stops declaring is the case a hand-written data
  // migration used to own. The sweep reads the table's own columns, so the group
  // is recorded and emptied on the boot that follows the sync commit — before
  // any DDL drops the column, which is what put its words out of reach.
  describe('a retired leaf group', () => {
    const NAVIGATION = { about_meditation: 'About Meditation', featured_caption: 'Featured' }

    it('sweeps a column the schema no longer declares, recording its words', async () => {
      await resetArchive()
      await payload.updateGlobal({ slug: SLUG, locale: 'en', data: { navigation: NAVIGATION } })
      await payload.updateGlobal({
        slug: SLUG,
        locale: 'fr',
        data: { navigation: { about_meditation: 'À propos de la méditation' } },
      })

      // The target declares `blocks.general` alone, so `navigation` is a column
      // the declaration does not reach — exactly a retired group's shape.
      await reconcileEnglishDefaults(payload, [target({ hours: { type: 'string' } })])

      const archive = await payload.kv.get<{ swept?: Record<string, Record<string, string>> }>(
        `translations:archive:${SLUG}`,
      )
      expect(archive?.swept?.['navigation.about_meditation']).toEqual({
        en: 'About Meditation',
        fr: 'À propos de la méditation',
      })

      const en = await payload.findGlobal({
        slug: SLUG,
        locale: 'en',
        fallbackLocale: false,
        depth: 0,
      })
      expect((en as { navigation?: Record<string, unknown> }).navigation ?? {}).toEqual({})
      await resetArchive()
    })

    // ⚠ A richText field is a jsonb column too, and its Lexical tree reads as a
    // group whose one undeclared key is `root`. Sweeping that would empty the
    // field. Only a column holding strings is a leaf group's, which is the test
    // the pass applies before it touches an undeclared column.
    it('leaves an undeclared column alone when its values are not strings', async () => {
      const tree = { root: { type: 'root', children: [] } }
      await withSchema(payload, async (tx) => {
        await tx.execute(sql`
          UPDATE "wm_web_translations_locales"
             SET "footer" = ${JSON.stringify(tree)}::jsonb
           WHERE "_locale" = 'en'`)
      })

      await reconcileEnglishDefaults(payload, [target({ hours: { type: 'string' } })])

      const stored = await withSchema(payload, async (tx) => {
        const result = (await tx.execute(sql`
          SELECT "footer" AS value FROM "wm_web_translations_locales" WHERE "_locale" = 'en'`)) as
          { rows?: Array<{ value: unknown }> } | Array<{ value: unknown }>
        const rows = Array.isArray(result) ? result : (result.rows ?? [])
        return rows[0]?.value
      })

      expect(stored).toEqual(tree)
    })
  })

  describe('the whole pass', () => {
    // ⚠ The count is the point, not a performance nicety. This pass runs on
    // every boot, and each step reads the stored copy it already has in memory
    // before issuing anything — so a declaration that has not moved costs the
    // table's column list plus one SELECT over those columns, and nothing else.
    // Writing unconditionally instead was measured at ~190 statements a boot
    // across the three globals, rising permanently with every rename ever
    // declared, because nothing prunes the swept record.
    it('costs two reads per table when nothing has changed', async () => {
      const declared = [
        target({
          hours: { type: 'string', default: 'Hours' },
          chakras: { type: 'string', default: 'Chakras' },
          minutes: { type: 'string', default: 'Minutes' },
        }),
      ]
      await reconcileEnglishDefaults(payload, declared)

      expect(await reconcileEnglishDefaults(payload, declared)).toBe(2)
    })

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
