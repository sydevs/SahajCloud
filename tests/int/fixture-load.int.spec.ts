import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { FIXTURES } from '@/fixture'
import { EVENT_IDS } from '@/fixture/events'
import { refusalLine } from '@/fixture/gate'
import { LOCK, loadFixture, type LoadReport } from '@/fixture/load'
import { fixture, type CollectionFixture } from '@/fixture/types'
import { loadServicePages, PAGE_SERVICE_GLOBALS, type PageService } from '@/lib/pageServices'

import { setLifecycleState } from '../utils/lifecycleFixtures'
import { createTestEnvironment } from '../utils/testHelpers'

/**
 * The preview fixture's loader (#1168): rows land at their pinned ids, a reload
 * with nothing changed writes nothing, an edit rewrites that row alone, a
 * dropped entry is pruned, and a row below the floor is never touched. Then the
 * committed fixture itself loads with no error and leaves nothing queued.
 */
describe('preview fixture loader', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    ;({ payload, cleanup } = await createTestEnvironment())
  }, 120_000)

  afterAll(async () => {
    await cleanup()
  })

  const narrators = (names: [number, string][]): CollectionFixture[] => [
    fixture(
      'narrators',
      names.map(([id, name]) => ({ id, data: { name, gender: 'female' as const } })),
    ) as CollectionFixture,
  ]

  const describe_ = ({ slug, id, error }: LoadReport['errors'][number]) =>
    `${slug}${id == null ? '' : ` ${id}`}: ${refusalLine(error)}`

  const read = (id: number) =>
    payload.findByID({ collection: 'narrators', id, depth: 0, disableErrors: true })

  describe('reconciling', () => {
    it('creates each row at its pinned id', async () => {
      const report = await loadFixture(
        payload,
        narrators([
          [1_906_001, 'Fixture Asha'],
          [1_906_002, 'Fixture Bea'],
        ]),
        [],
      )
      expect(report).toMatchObject({ created: 2, updated: 0, deleted: 0, errors: [] })
      expect((await read(1_906_001))?.name).toBe('Fixture Asha')
    })

    it('writes nothing when nothing changed', async () => {
      const report = await loadFixture(
        payload,
        narrators([
          [1_906_001, 'Fixture Asha'],
          [1_906_002, 'Fixture Bea'],
        ]),
        [],
      )
      expect(report).toMatchObject({ created: 0, updated: 0, deleted: 0, unchanged: 2 })
    })

    it('rewrites only the entry that changed', async () => {
      const report = await loadFixture(
        payload,
        narrators([
          [1_906_001, 'Fixture Asha'],
          [1_906_002, 'Fixture Beatrix'],
        ]),
        [],
      )
      expect(report).toMatchObject({ created: 0, updated: 1, unchanged: 1 })
      expect((await read(1_906_002))?.name).toBe('Fixture Beatrix')
    })

    it('prunes a dropped entry, and never a row below the floor', async () => {
      const own = await payload.create({
        collection: 'narrators',
        data: { name: 'A person’s own narrator', gender: 'male' },
      })
      const report = await loadFixture(payload, narrators([[1_906_001, 'Fixture Asha']]), [])
      expect(report).toMatchObject({ deleted: 1, errors: [] })
      expect(await read(1_906_002)).toBeNull()
      expect(await payload.kv.get('fixture:narrators:1906002')).toBeNull()
      expect((await read(own.id))?.name).toBe('A person’s own narrator')
    })
  })

  describe('the committed fixture', () => {
    it('loads with no error, every row at its pinned id', async () => {
      const report = await loadFixture(payload, FIXTURES)
      expect(report.errors.map(describe_)).toEqual([])
      for (const { slug, entries } of FIXTURES) {
        const { docs } = await payload.db.find<{ id: number }>({
          collection: slug,
          where: { id: { in: entries.map((e) => e.id) } },
          limit: 0,
          pagination: false,
          select: { id: true },
        })
        expect(docs.map((d) => Number(d.id)).sort(), slug).toEqual(entries.map((e) => e.id).sort())
      }
    }, 300_000)

    // The point of seeding the globals: without them every preview shows the
    // sidebar table refusing every page, which is what a reviewer opens.
    it('places pages in both services, by name and by tag', async () => {
      for (const service of Object.keys(PAGE_SERVICE_GLOBALS) as PageService[]) {
        const req = { payload, context: {} } as unknown as PayloadRequest
        const placed = await loadServicePages(req, service)
        expect(placed.named.size, service).toBeGreaterThan(0)
        expect(placed.tags.length, service).toBeGreaterThan(0)
      }
    })

    it('leaves no job queued and no invitation due', async () => {
      const queued = await payload.count({
        collection: 'payload-jobs',
        where: { completedAt: { exists: false } },
        overrideAccess: true,
      })
      expect(queued.totalDocs).toBe(0)
      const invited = await payload.count({
        collection: 'managers',
        where: { invitationDueAt: { exists: true } },
        overrideAccess: true,
      })
      expect(invited.totalDocs).toBe(0)
    })

    it('writes nothing on a second boot', async () => {
      const report = await loadFixture(payload, FIXTURES)
      expect(report.errors.map(describe_)).toEqual([])
      expect(report).toMatchObject({ created: 0, updated: 0, deleted: 0 })
    }, 300_000)
  })
  // Unbounded, one holder wedged a preview at `fixture: loading` past the ten
  // minutes CI waits, and the annotation could only point at a deploy log no
  // cloud session can open (#1434, #1430).
  describe('the advisory lock', () => {
    it('gives up on a holder that never lets go, and says so', async () => {
      const holder = await payload.db.pool.connect()
      try {
        await holder.query('SELECT pg_advisory_lock(hashtext($1))', [LOCK])

        const started = Date.now()
        const report = await loadFixture(
          payload,
          narrators([[1_906_900, 'Fixture Wait']]),
          [],
          new Date(),
          1_000,
        )
        const waited = Date.now() - started

        expect(report).toMatchObject({ created: 0, updated: 0, deleted: 0, unchanged: 0 })
        expect(report.errors.map(describe_)).toEqual([
          expect.stringContaining(`${LOCK}: another boot held this advisory lock`),
        ])
        // The point is that it ENDS. A generous ceiling: the assertion above is
        // meaningless if the wait was never bounded at all.
        expect(waited).toBeLessThan(30_000)
        expect(await read(1_906_900)).toBeNull()
      } finally {
        await holder.query('SELECT pg_advisory_unlock(hashtext($1))', [LOCK])
        holder.release()
      }
    }, 120_000)

    it('leaves the bound on no connection it gives back to the pool', async () => {
      // Nothing to write: this case is about the connection, not the rows.
      await loadFixture(payload, [], [], new Date(), 1_000)

      // A pooled client carries whatever the last borrower set. Every idle
      // connection is read, not one: which one `connect()` hands back is the
      // pool's business, so asking for a single one can pass having proven
      // nothing.
      const idle = await Promise.all(
        Array.from({ length: payload.db.pool.idleCount }, () => payload.db.pool.connect()),
      )
      try {
        expect(idle.length).toBeGreaterThan(0)
        for (const client of idle) {
          expect((await client.query('SHOW lock_timeout')).rows[0]).toEqual({ lock_timeout: '0' })
        }
      } finally {
        idle.forEach((client) => client.release())
      }
    }, 120_000)
  })

  /**
   * What the stored hash cannot see: a writer other than this loader. A boot has to undo it,
   * because the next change to the entry — or, for a dated one, the first boot of a new day — is
   * too late for a required check (#1370). Each case runs on the committed fixture and leaves it
   * healed, so the next one starts level.
   */
  describe('healing what another writer did', () => {
    const UNVERIFIED = EVENT_IDS.unverified
    /** A vote on it, `registration(1_026_010, …)` in `src/fixture/user-submissions.ts`. */
    const VOTE = 1_026_010
    /** Voted down, and the fixture's one draft event carrying a state. */
    const DENIED = EVENT_IDS.denied

    const event = (id: number) =>
      payload.findByID({
        collection: 'events',
        id,
        depth: 0,
        disableErrors: true,
        overrideAccess: true,
        trash: true,
      })

    const voteOn = (id: number) =>
      payload.findByID({
        collection: 'user-submissions',
        id,
        depth: 0,
        disableErrors: true,
        overrideAccess: true,
      })

    it('restores a stage a job moved, on the same clock', async () => {
      // Below the hooks, as the job's own bookkeeping write is.
      await setLifecycleState({
        payload,
        collection: 'events',
        id: UNVERIFIED,
        data: { verificationStage: 'reminded' },
      })

      const report = await loadFixture(payload, FIXTURES)

      expect(report.errors.map(describe_)).toEqual([])
      expect((await event(UNVERIFIED))?.verificationStage).toBe('unverified')
    }, 300_000)

    it('restores a row trashed under it', async () => {
      await payload.update({
        collection: 'events',
        id: UNVERIFIED,
        data: { deletedAt: new Date().toISOString() },
        overrideAccess: true,
      })

      const report = await loadFixture(payload, FIXTURES)

      expect(report.errors.map(describe_)).toEqual([])
      expect((await event(UNVERIFIED))?.deletedAt).toBeFalsy()
    }, 300_000)

    it('restores a relationship whose target was deleted under it', async () => {
      await payload.delete({
        collection: 'events',
        id: UNVERIFIED,
        overrideAccess: true,
        trash: true,
      })
      // The column is `ON DELETE SET NULL`, so the votes survive pointing at
      // nothing — and their own hashes still match.
      expect(await voteOn(VOTE)).toMatchObject({ event: null })

      const report = await loadFixture(payload, FIXTURES)

      expect(report.errors.map(describe_)).toEqual([])
      expect(await event(UNVERIFIED)).not.toBeNull()
      expect(await voteOn(VOTE)).toMatchObject({ event: UNVERIFIED })
    }, 300_000)

    it('still leaves an edit of its own alone', async () => {
      await payload.update({
        collection: 'events',
        id: UNVERIFIED,
        data: { registrationLimit: 21 },
        overrideAccess: true,
      })

      const report = await loadFixture(payload, FIXTURES)

      expect(report).toMatchObject({ created: 0, updated: 0, deleted: 0 })
      expect((await event(UNVERIFIED))?.registrationLimit).toBe(21)
    }, 300_000)

    it('leaves a drafted row alone rather than rewriting it every boot', async () => {
      await setLifecycleState({
        payload,
        collection: 'events',
        id: DENIED,
        data: { verificationStage: 'unverified' },
      })

      const report = await loadFixture(payload, FIXTURES)

      // The `shortcut:` on `rowStanding`: a draft write cannot reach the main
      // row's columns, so comparing them would rewrite this row for ever.
      expect(report).toMatchObject({ created: 0, updated: 0, deleted: 0 })
    }, 300_000)
  })
})
