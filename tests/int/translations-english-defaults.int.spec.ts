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
 * a case driven by one would change meaning on a sync commit — and the three
 * steps need a declaration this file controls: a key present then absent, a
 * `renamedFrom`, a plural family, a default that changes between two runs.
 * `blocks.general` on `wm-web-translations` is the column they all write to,
 * and its six keys are real, so `updateGlobal` can seed them.
 *
 * ⚠ **The cases share `payload.kv`, deliberately.** The archive is what makes a
 * rename one-shot and a rewording safe, so the cases that observe either run in
 * order and a case owning its record resets it.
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

  describe('a retired key', () => {
    // ⚠ **The stored copy is left as it is.** The shape Payload validates
    // against is open (`src/fields/translationsField.ts`), so a key the schema
    // stopped declaring costs an unread entry in a blob the admin renders from
    // the schema — and deleting it instead cost a sweep, a restore, and a
    // durable record of every word either had taken away.
    it('leaves a stored key the schema no longer declares, in every locale', async () => {
      await writeBlocksGeneral('en', { hours: 'Hours', seconds: 'Seconds' })
      await writeBlocksGeneral('fr', { hours: 'Heures', seconds: 'Secondes' })

      await reconcileEnglishDefaults(payload, [target({ hours: { type: 'string' } })])

      expect((await blocksGeneral('en')).seconds).toBe('Seconds')
      expect((await blocksGeneral('fr')).seconds).toBe('Secondes')
    })

    // The refusal the sweep existed to avoid, and the whole reason the shape is
    // open: a closed one validated the stored column on every save of the
    // document, so an undeclared key refused a save of a tab nobody opened.
    // Saving `blocks.general` itself would replace the key and prove nothing.
    it('leaves the global saveable from a tab that never held it', async () => {
      await expect(
        payload.updateGlobal({
          slug: SLUG,
          locale: 'en',
          data: { navigation: { about_meditation: 'About Meditation' } },
        }),
      ).resolves.toBeDefined()

      expect((await blocksGeneral('en')).seconds).toBe('Seconds')
    })

    // A site re-declaring a key it dropped needs no restore: the words were
    // never taken away. SahajAtlasWeb#466's ten keys are the first real case.
    // The empty archive is the point — nothing is read back.
    it('gives a re-declared key its words back, with no record to read', async () => {
      await resetArchive()

      await reconcileEnglishDefaults(payload, [
        target({
          hours: { type: 'string' },
          // The stored words must win over this, or the key would come back
          // reading the English default in every locale.
          seconds: { type: 'string', default: 'Seconds, declared' },
        }),
      ])

      expect((await blocksGeneral('en')).seconds).toBe('Seconds')
      expect((await blocksGeneral('fr')).seconds).toBe('Secondes')
    })
  })

  describe('renames', () => {
    // This replaces the copy-translations migrations. Without it a rename is a
    // removal and an addition: the new key renders English in every locale
    // while the old key's translations sit unread under a name nothing reads.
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
      // ⚠ This case owns its archive: an earlier case has already recorded a
      // declared default for `minutes`, and the rename's one replacing write is
      // gated on exactly that record.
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

  // A whole leaf group a site stops declaring, whose column therefore outlives
  // its declaration: a sync commit carries no DDL. The column is left alone, and
  // a `renamedFrom` reads it — which is why the retiring deploy must not drop it
  // (`src/migrations/AGENTS.md`).
  describe('a retired leaf group', () => {
    const NAVIGATION = { about_meditation: 'About Meditation', featured_caption: 'Featured' }

    it('leaves a column the schema no longer declares alone', async () => {
      await payload.updateGlobal({ slug: SLUG, locale: 'en', data: { navigation: NAVIGATION } })
      await payload.updateGlobal({
        slug: SLUG,
        locale: 'fr',
        data: { navigation: { about_meditation: 'À propos de la méditation' } },
      })

      // The target declares `blocks.general` alone, so `navigation` is a column
      // the declaration does not reach — exactly a retired group's shape.
      await reconcileEnglishDefaults(payload, [target({ hours: { type: 'string' } })])

      const en = await payload.findGlobal({
        slug: SLUG,
        locale: 'en',
        fallbackLocale: false,
        depth: 0,
      })
      expect((en as { navigation?: Record<string, unknown> }).navigation).toMatchObject(NAVIGATION)
    })

    it('carries its words to a key declaring renamedFrom across groups', async () => {
      await resetArchive()
      await writeBlocksGeneral('en', { hours: 'Hours' })
      await writeBlocksGeneral('fr', { hours: 'Heures' })

      await reconcileEnglishDefaults(payload, [
        target({
          hours: { type: 'string' },
          about: { type: 'string', default: 'About', renamedFrom: 'navigation.about_meditation' },
        }),
      ])

      expect((await blocksGeneral('en')).about).toBe('About Meditation')
      expect((await blocksGeneral('fr')).about).toBe('À propos de la méditation')
    })

    // The version half. A global's update loads the document it is about to
    // write from the `latest: true` version row, so a carried value missing
    // there is undone by the next ordinary save. Only a direct read proves the
    // row: an ordinary save writes it on the way past either way.
    it('carries them into the version rows too', async () => {
      const stored = await withSchema(payload, async (tx) => {
        const result = (await tx.execute(sql`
          SELECT "version_blocks_general" ->> 'about' AS value
            FROM "_wm_web_translations_v_locales"
           WHERE "_locale" = 'fr'
             AND "_parent_id" IN (SELECT "id" FROM "_wm_web_translations_v" WHERE "latest")`)) as
          { rows?: Array<{ value: unknown }> } | Array<{ value: unknown }>
        const rows = Array.isArray(result) ? result : (result.rows ?? [])
        return rows[0]?.value
      })

      expect(stored).toBe('À propos de la méditation')
    })

    // ⚠ **The declaration outlives the column.** A later deploy drops a retired
    // group's column while upstream keeps its `renamedFrom`, and selecting a
    // column that is gone throws — `payload.config.ts` catches that, so the
    // whole pass would stop, on this boot and every one after it.
    it('reports a renamedFrom whose column is gone, and finishes the pass', async () => {
      await resetArchive()
      await writeBlocksGeneral('en', { hours: 'Hours' })

      await reconcileEnglishDefaults(payload, [
        target({
          hours: { type: 'string' },
          dropped: { type: 'string', default: 'Dropped', renamedFrom: 'gone_group.email' },
        }),
      ])

      expect((await blocksGeneral('en')).dropped).toBe('Dropped')
    })

    // ⚠ **The report is an event, not a state.** Nothing can be carried once
    // the column is gone, so a site left unrecorded makes the error above
    // permanent: a database built after the drop prints one line per
    // declaration, on every boot, over words it never held (#1372).
    it('records the gone column, so it reports once and not on every boot', async () => {
      await resetArchive()
      await writeBlocksGeneral('en', { hours: 'Hours' })
      const declared = [
        target({
          hours: { type: 'string' },
          dropped: { type: 'string', default: 'Dropped', renamedFrom: 'gone_group.email' },
        }),
      ]

      await reconcileEnglishDefaults(payload, declared)

      const archive = await payload.kv.get<{ renames?: Record<string, string> }>(
        `translations:archive:${SLUG}`,
      )
      expect(archive?.renames?.['blocks_general.dropped']).toBe('gone_group.email')

      // One read of the declared columns, one of the column list. A second
      // report would have cost neither, so the count alone does not hold this —
      // the record above is what does.
      expect(await reconcileEnglishDefaults(payload, declared)).toBe(2)
    })
  })

  describe('the whole pass', () => {
    // ⚠ The count is the point, not a performance nicety. This pass runs on
    // every boot, and each step reads the stored copy it already has in memory
    // before issuing anything — so a declaration that has not moved costs one
    // SELECT over the table's declared columns and nothing else. The column list
    // is a second read, asked for only where a `renamedFrom` names a group no
    // leaf declares. Writing unconditionally instead was measured at ~190
    // statements a boot across the three globals.
    it('costs one read per table when nothing has changed', async () => {
      const declared = [
        target({
          hours: { type: 'string', default: 'Hours' },
          chakras: { type: 'string', default: 'Chakras' },
          minutes: { type: 'string', default: 'Minutes' },
        }),
      ]
      await reconcileEnglishDefaults(payload, declared)

      expect(await reconcileEnglishDefaults(payload, declared)).toBe(1)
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
