/**
 * The two writes under `src/lib/atomicWrites/` (#1116), and the bookkeeping
 * write built on the second of them (`@/lib/events/`, #1390).
 *
 * The first two exist because a background writer reads a row, spends seconds
 * sending an email or rendering a page, and only then writes — so what these
 * pin is what a second writer working on the same row in that window keeps.
 * The third guards the same row against the manager editing it, which is the
 * same question asked of a person instead of a job.
 *
 * They are exercised here rather than in the unit lane because none is a fold:
 * one inserts a row of its own into the log's table, the second turns on
 * Payload re-selecting the row at write time, and the third is about which of
 * two stored rows each write reads and leaves behind.
 */
import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { DEFAULT_LOG_LIMIT, asLog, type LogEntry, toLogRow } from '@/fields'
import { appendLogEntry } from '@/lib/atomicWrites/appendLogEntry'
import { updateIfUnchanged } from '@/lib/atomicWrites/updateIfUnchanged'
import { updateEventWithoutPublishing } from '@/lib/events/updateEventWithoutPublishing'
import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { withActor } from '@/lib/stateMachine/actor'

import { setLifecycleState } from '../utils/lifecycleFixtures'
import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

const entry = (key: string): LogEntry => ({
  at: '2026-11-11T10:00:00.000Z',
  type: 'test',
  key,
  cells: { activity: `Entry ${key}` },
})

describe('atomic writes', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
  })

  afterAll(async () => {
    await cleanup()
  })

  const newEvent = async () => (await testData.createEvent(payload, { title: 'Atomic' })).id

  const storedLog = async (id: number) =>
    asLog(
      (await payload.findByID({ collection: 'events', id, depth: 0, overrideAccess: true }))
        .activityLog,
    )

  /**
   * Put the log into a known state before the case appends to it. An ordinary
   * save, which is the point: it writes the version row too, and the appends
   * below are about what survives beside one.
   */
  const seedLog = (id: number, entries: LogEntry[]) =>
    payload.update({
      collection: 'events',
      id,
      data: { activityLog: entries.map(toLogRow) },
      context: { skipVerifyHook: true },
      overrideAccess: true,
    })

  describe('appendLogEntry', () => {
    it('appends to a log nothing has written yet', async () => {
      const id = await newEvent()
      await seedLog(id, [])

      await appendLogEntry({ payload, collection: 'events', id, entry: entry('a') })

      expect((await storedLog(id)).map((row) => row.key)).toEqual(['a'])
    })

    it('keeps the entries of a writer working from the same stale copy', async () => {
      // The defect: both writers read `[]`, each wrote its own one-entry array,
      // and the second overwrote the first. Neither reads the column now.
      const id = await newEvent()
      await seedLog(id, [])

      await appendLogEntry({ payload, collection: 'events', id, entry: entry('first') })
      await appendLogEntry({ payload, collection: 'events', id, entry: entry('second') })

      expect((await storedLog(id)).map((row) => row.key)).toEqual(['first', 'second'])
    })

    it('trims to the shared limit, oldest first', async () => {
      const id = await newEvent()
      await seedLog(
        id,
        Array.from({ length: DEFAULT_LOG_LIMIT }, (_, index) => entry(`old-${index}`)),
      )

      await appendLogEntry({ payload, collection: 'events', id, entry: entry('newest') })

      const log = await storedLog(id)
      expect(log).toHaveLength(DEFAULT_LOG_LIMIT)
      expect(log[0].key).toBe('old-1')
      expect(log[log.length - 1].key).toBe('newest')
    })

    it('reaches a draft read of a collection carrying versions', async () => {
      // `events` carries drafts, so the admin edit view — the Activity Log
      // table's only reader — loads the `latest: true` version row and never
      // the main one.
      const id = await newEvent()
      await seedLog(id, [])

      await appendLogEntry({ payload, collection: 'events', id, entry: entry('visible') })

      const drafted = await payload.findByID({
        collection: 'events',
        id,
        depth: 0,
        draft: true,
        overrideAccess: true,
      })
      expect(asLog(drafted.activityLog).map((row) => row.key)).toEqual(['visible'])
    })

    it('survives the next ordinary update of the same row', async () => {
      // `updateByID` loads the document it is about to write from that same
      // version row and writes the merged whole back, so an entry missing
      // there is an entry the next unrelated save deletes.
      const id = await newEvent()
      await seedLog(id, [])

      await appendLogEntry({ payload, collection: 'events', id, entry: entry('kept') })
      await payload.update({
        collection: 'events',
        id,
        data: { confidenceScore: 42 },
        context: { skipVerifyHook: true },
        overrideAccess: true,
      })

      expect((await storedLog(id)).map((row) => row.key)).toEqual(['kept'])
    })

    it('joins the transaction its request carries', async () => {
      // Two callers are `afterChange` hooks whose transaction has already
      // written the row they log on. A write on another connection would wait
      // on that row lock for ever; this proves it is the same connection.
      const id = await newEvent()
      await seedLog(id, [])

      const transactionID = await payload.db.beginTransaction()
      if (transactionID === null) throw new Error('the adapter opened no transaction')
      await appendLogEntry({
        payload,
        collection: 'events',
        id,
        entry: entry('rolled-back'),
        req: { payload, transactionID } as unknown as PayloadRequest,
      })
      await payload.db.rollbackTransaction(transactionID)

      expect(await storedLog(id)).toEqual([])
    })
  })

  describe('updateIfUnchanged', () => {
    const stageOf = async (id: number) =>
      (await payload.findByID({ collection: 'events', id, depth: 0, overrideAccess: true }))
        .verificationStage

    it('writes while the row still holds what the caller read', async () => {
      const id = await newEvent()

      const written = await updateIfUnchanged({
        payload,
        collection: 'events',
        id,
        expect: { verificationStage: { equals: 'verified' } },
        data: { verificationStage: 'reminded' },
        overrideAccess: true,
        // The caller this stands in for is the nightly advance, and the
        // lifecycle guard reads the writer off the write's own context.
        context: withActor({ skipVerifyHook: true }, EVENT_MACHINE, 'job:expireEvents'),
      })

      expect(written).toBe(true)
      expect(await stageOf(id)).toBe('reminded')
    })

    it('writes nothing once the row has moved', async () => {
      const id = await newEvent()
      // The other writer's result, as a fixture: no single move takes an event
      // from `verified` to `escalated`, which is the point of the race.
      await setLifecycleState({
        payload,
        collection: 'events',
        id,
        data: { verificationStage: 'escalated' },
      })

      const written = await updateIfUnchanged({
        payload,
        collection: 'events',
        id,
        // What a slow caller read before the write above landed.
        expect: { verificationStage: { equals: 'verified' } },
        data: { verificationStage: 'reminded' },
        overrideAccess: true,
        // The caller this stands in for is the nightly advance, and the
        // lifecycle guard reads the writer off the write's own context.
        context: withActor({ skipVerifyHook: true }, EVENT_MACHINE, 'job:expireEvents'),
      })

      expect(written).toBe(false)
      expect(await stageOf(id)).toBe('escalated')
    })

    it('reads a null the caller read as a condition of its own', async () => {
      // `nextCheckAt` is null on an event with nothing scheduled, and the
      // ExpireEvents advance conditions on it as read.
      const id = await newEvent()
      await payload.db.updateOne({
        collection: 'events',
        id,
        data: { nextCheckAt: null } as never,
        req: undefined,
      })

      expect(
        await updateIfUnchanged({
          payload,
          collection: 'events',
          id,
          expect: { nextCheckAt: { equals: null } },
          data: { verificationStage: 'reminded' },
          overrideAccess: true,
          context: withActor({ skipVerifyHook: true }, EVENT_MACHINE, 'job:expireEvents'),
        }),
      ).toBe(true)
      expect(await stageOf(id)).toBe('reminded')
    })
  })

  describe('updateEventWithoutPublishing', () => {
    const DRAFT_NAME = 'Half-edited Contact'
    const DUE = '2027-03-01T00:00:00.000Z'

    /** The row Payload's unpublish overwrites, selected the way it selects it. */
    const latestVersion = async (id: number) => {
      const { docs } = await payload.db.findVersions<Record<string, unknown>>({
        collection: 'events',
        where: { parent: { equals: id } },
        sort: '-updatedAt',
        limit: 1,
        pagination: false,
      })
      return docs[0]
    }

    const liveRow = (id: number) =>
      payload.findByID({ collection: 'events', id, depth: 0, overrideAccess: true })

    /** A live class: `testData.createEvent` opens one as a draft. */
    const publishedEvent = async () =>
      (await testData.createEvent(payload, { title: 'Live', _status: 'published' } as never)).id

    /**
     * A published class a manager has half-edited. One fixture entry cannot hold
     * both states, so the pending draft is a second save rather than a seed.
     */
    const withPendingDraft = async (id: number, data: Record<string, unknown> = {}) => {
      await payload.update({
        collection: 'events',
        id,
        draft: true,
        data: { contactName: DRAFT_NAME, _status: 'draft', ...data } as never,
        context: { skipVerifyHook: true },
        overrideAccess: true,
      })
      return id
    }

    it('leaves the live row published and the pending draft where it was', async () => {
      const id = await withPendingDraft(await publishedEvent())
      const before = await latestVersion(id)
      expect(before?.version._status).toBe('draft')

      expect(await updateEventWithoutPublishing({ payload, id, data: { nextCheckAt: DUE } })).toBe(
        true,
      )

      const live = await liveRow(id)
      expect(live._status).toBe('published')
      expect(live.contactName).toBe('Test Contact')

      const after = await latestVersion(id)
      expect(after?.id).toBe(before?.id)
      expect(after?.version._status).toBe('draft')
      expect(after?.version.contactName).toBe(DRAFT_NAME)
    })

    // `syncEventFullness` clears the flag on a class with no limit, so `data`
    // and the row disagree and only the row is right.
    it('carries onto the draft what the write landed, not what it was sent', async () => {
      const id = await withPendingDraft(await publishedEvent())

      await updateEventWithoutPublishing({ payload, id, data: { registrationsFull: true } })

      expect((await liveRow(id)).registrationsFull).toBe(false)
      const after = await latestVersion(id)
      expect(after?.version.registrationsFull).toBe(false)
      expect(after?.version.contactName).toBe(DRAFT_NAME)
    })

    it("publishes the draft's own text afterwards, keeping the bookkeeping", async () => {
      const id = await withPendingDraft(await publishedEvent())
      await updateEventWithoutPublishing({ payload, id, data: { nextCheckAt: DUE } })

      await payload.update({
        collection: 'events',
        id,
        data: { _status: 'published' },
        context: { skipVerifyHook: true },
        overrideAccess: true,
      })

      const live = await liveRow(id)
      expect(live.contactName).toBe(DRAFT_NAME)
      expect(live.nextCheckAt).toBe(DUE)
    })

    // Its later saves live in the version row, never in the main one, so the
    // `where` form reads the text the class was created with.
    it('keeps the newest draft text on a class that has only ever been a draft', async () => {
      const event = await testData.createEvent(payload, {
        title: 'Never Published',
        _status: 'draft',
      } as never)
      await withPendingDraft(event.id)

      await updateEventWithoutPublishing({ payload, id: event.id, data: { nextCheckAt: DUE } })

      const after = await latestVersion(event.id)
      expect(after?.version._status).toBe('draft')
      expect(after?.version.contactName).toBe(DRAFT_NAME)
    })

    // The community's denial is the one write that unpublishes through here.
    it('keeps the pending draft when the write unpublishes, and restamps it', async () => {
      const id = await withPendingDraft(await publishedEvent())
      expect((await latestVersion(id))?.version.publicStatus).toBe('public')

      await updateEventWithoutPublishing({ payload, id, data: { _status: 'draft' } })

      const live = await liveRow(id)
      expect(live._status).toBe('draft')
      expect(live.publicStatus).toBe('draft')

      const after = await latestVersion(id)
      expect(after?.version._status).toBe('draft')
      expect(after?.version.contactName).toBe(DRAFT_NAME)
      // Stale at `public`, the next draft save would read the class as live
      // still (`src/collections/Events/AGENTS.md`).
      expect(after?.version.publicStatus).toBe('draft')
    })

    // `LocalizeEventAddress` names a street and town that the manager may be
    // moving at the same time, so only the same place may be named over.
    describe('an address write', () => {
      const PLACE = {
        mapboxId: 'urn:mbxadr:first-place',
        street: 'Old Street 1',
        city: 'Old Town',
        country: 'RU',
        latitude: 55.75,
        longitude: 37.61,
      }

      const offlineEvent = async () =>
        (
          await testData.createEvent(payload, {
            title: 'Offline',
            _status: 'published',
            eventType: 'offline',
            address: PLACE,
          } as never)
        ).id

      const draftAddress = async (id: number, address: Record<string, unknown>) =>
        withPendingDraft(id, { address: { ...PLACE, ...address } })

      const nameIt = (id: number) =>
        updateEventWithoutPublishing({
          payload,
          id,
          locale: 'all',
          data: { address: { street: { en: 'Named Street' }, city: { en: 'Named Town' } } },
          expect: { 'address.mapboxId': { equals: PLACE.mapboxId } },
        })

      it("names the draft's street and town while it is at the same place", async () => {
        const id = await draftAddress(await offlineEvent(), {
          street: 'Draft Street',
          postCode: 'W1A 1AA',
        })

        expect(await nameIt(id)).toBe(true)

        const address = (await latestVersion(id))?.version.address as Record<string, unknown>
        expect(address.street).toMatchObject({ en: 'Named Street' })
        expect(address.city).toMatchObject({ en: 'Named Town' })
        // Replacing the group rather than merging into it drops these.
        expect(address.postCode).toBe('W1A 1AA')
        expect(address.latitude).toBe(PLACE.latitude)
      })

      it('leaves them alone once the manager has moved the class', async () => {
        const id = await draftAddress(await offlineEvent(), {
          mapboxId: 'urn:mbxadr:second-place',
          street: 'Draft Street',
          city: 'Draft Town',
        })

        expect(await nameIt(id)).toBe(true)

        const address = (await latestVersion(id))?.version.address as Record<string, unknown>
        expect(address.street).toMatchObject({ en: 'Draft Street' })
        expect(address.city).toMatchObject({ en: 'Draft Town' })
      })
    })

    it('leaves the version row carrying the write on a class with no pending draft', async () => {
      const id = await publishedEvent()

      await updateEventWithoutPublishing({ payload, id, data: { nextCheckAt: DUE } })

      const live = await liveRow(id)
      const after = await latestVersion(id)
      expect(after?.version._status).toBe('published')
      expect(after?.version.contactName).toBe(live.contactName)
      expect(new Date(after?.version.nextCheckAt as string).toISOString()).toBe(DUE)
    })

    it('writes neither row once the expect no longer matches', async () => {
      const id = await withPendingDraft(await publishedEvent())
      // A stage the class was never at, which is what makes the write a lost race.
      const watermark = (await liveRow(id)).nextCheckAt

      const landed = await updateEventWithoutPublishing({
        payload,
        id,
        data: { nextCheckAt: DUE },
        expect: { verificationStage: { equals: 'escalated' } },
      })

      expect(landed).toBe(false)
      expect((await liveRow(id)).nextCheckAt).toBe(watermark)
      const after = await latestVersion(id)
      expect(after?.version.contactName).toBe(DRAFT_NAME)
    })

    it('raises on a genuine failure and changes neither row', async () => {
      const id = await withPendingDraft(await publishedEvent())

      await expect(
        updateEventWithoutPublishing({
          payload,
          id,
          data: { _status: 'not-a-status' } as never,
        }),
      ).rejects.toThrow(/invalid/i)

      expect((await liveRow(id))._status).toBe('published')
      expect((await latestVersion(id))?.version.contactName).toBe(DRAFT_NAME)
    })

    // Two callers run inside a visitor's transaction, and a rolled-back
    // registration must take the bookkeeping and the restore with it.
    it("commits nothing of its own inside a caller's transaction", async () => {
      const id = await withPendingDraft(await publishedEvent())
      const watermark = (await liveRow(id)).nextCheckAt

      const transactionID = await payload.db.beginTransaction()
      if (transactionID === null) throw new Error('the adapter opened no transaction')
      await updateEventWithoutPublishing({
        payload,
        id,
        data: { nextCheckAt: DUE },
        req: { payload, transactionID } as unknown as PayloadRequest,
      })
      await payload.db.rollbackTransaction(transactionID)

      expect((await liveRow(id)).nextCheckAt).toBe(watermark)
    })
  })
})
