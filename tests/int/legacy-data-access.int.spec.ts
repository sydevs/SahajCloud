/**
 * `legacyData` is readable by admins alone, on every collection declaring it
 * (#1231).
 *
 * ⚠ Every case reads the column back through `overrideAccess: false`, never
 * `hasPermission`: the sibling hole #908 closed was open while a permission
 * check answered "denied". The admin case is the non-vacuity for each refusal.
 */
import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { withActor } from '@/lib/stateMachine/actor'
import type { Client, Event, Manager, Region, User } from '@/payload-types'
import { readLockOf } from '@/plugins/access'

import { createData, testData } from '../utils/testData'
import {
  createClientAuthenticatedRequest,
  createTestEnvironment,
  idOnlySelect,
} from '../utils/testHelpers'

/** The key the widget ships in every host page. */
const ATLAS_API_KEY = 'atlas-widget-key-for-legacy-data-spec'
/** The address inside each imported row, and the one value no refusal may leak. */
const IMPORTED_EMAIL = 'imported-contact@example.com'

const importRow = () => ({
  contact_name: 'Imported Contact',
  contact_email: IMPORTED_EMAIL,
  contact_phone: '+15550000002',
})

describe('legacyData access (#1231)', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let admin: Manager
  /** Listed on the region below, so the Atlas roles derive — never an admin. */
  let regionManager: Manager
  let client: Client
  let event: Event
  let region: Region
  let registrant: User
  /** Every collection declaring the column, and the row this spec seeded in it. */
  let rows: Record<string, number>

  /** A published client key, as API-key auth builds one. */
  const clientReq = (): PayloadRequest =>
    ({
      ...createClientAuthenticatedRequest(client.id, ATLAS_API_KEY, ['sahaj-atlas-client']),
      payload,
      routeParams: {},
      context: {},
    }) as unknown as PayloadRequest

  const managerReq = (manager: Manager): PayloadRequest =>
    ({
      payload,
      headers: new Headers(),
      routeParams: {},
      context: {},
      locale: 'en',
      user: { ...manager, collection: 'managers' },
    }) as unknown as PayloadRequest

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    admin = env.adminUser

    const listed = await testData.createManager(payload, {
      name: 'Region Manager',
      email: 'legacy-region-manager@example.com',
      roles: [],
      legacyId: 9001,
      legacyData: importRow(),
    })
    region = await testData.createRegion(payload, {
      label: 'Legacy City',
      managers: [listed.id],
      legacyId: 9002,
      legacyData: importRow(),
    })
    // The listing is the role, so the manager is re-read once it exists.
    regionManager = await testData.authUser(payload, listed)
    ;[event, client, registrant] = await Promise.all([
      testData.createEvent(payload, {
        title: 'Legacy Class',
        region: region.id,
        manager: listed.id,
        _status: 'published',
        legacyId: 9003,
        legacyData: importRow(),
      }),
      testData.createClient(payload, listed.id, {
        label: 'Atlas Widget Key',
        roles: ['sahaj-atlas-client'],
        apiKey: ATLAS_API_KEY,
        legacyId: 9004,
        legacyData: importRow(),
      }),
      payload.create({
        collection: 'users',
        data: createData<'users'>({
          name: 'Legacy Registrant',
          email: 'legacy-registrant@example.com',
          legacyId: 9005,
          legacyData: importRow(),
        }),
      }),
    ])

    rows = {
      clients: client.id,
      events: event.id,
      managers: regionManager.id,
      regions: region.id,
      users: registrant.id,
    }
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('the collections declaring the column', () => {
    it('are the five this spec covers, and no other', () => {
      // Both directions. Listing them here alone would leave a sixth collection
      // spreading `legacyMigrationFields()` silently uncovered.
      const declaring = payload.config.collections
        .filter((collection) =>
          collection.flattenedFields.some((field) => field.name === 'legacyData'),
        )
        .map((collection) => collection.slug)

      expect(declaring.sort()).toEqual(Object.keys(rows).sort())
    })

    it('answer "no" to a non-admin manager and "yes" to an admin, on every one', async () => {
      // ⚠ The lock is EVALUATED, not counted: a `read` that is a function and
      // wide open carries a lock and leaks anyway (#908). It is the only cover
      // for `users`, whose collection a non-admin manager cannot read at all.
      const evaluate = async (slug: string, req: PayloadRequest) => {
        const field = payload.collections[
          slug as keyof typeof payload.collections
        ].config.flattenedFields.find((candidate) => candidate.name === 'legacyData')
        const lock = readLockOf(field!)
        if (!lock) return true
        // ⚠ Handed the row it is about: `selfOrAdminFieldAccess`, which locked
        // this column on `managers` before, answers "no" with no row either way.
        const id = rows[slug]
        return lock({ id, data: {}, doc: { id } as never, siblingData: {}, req })
      }

      for (const slug of Object.keys(rows)) {
        expect(await evaluate(slug, managerReq(regionManager)), slug).toBe(false)
        expect(await evaluate(slug, managerReq(admin)), slug).toBe(true)
      }
    })
  })

  describe('a published client key', () => {
    it('gets no legacyData from events or regions, even asking for it by name', async () => {
      for (const [collection, legacyId] of [
        ['events', 9003],
        ['regions', 9002],
      ] as const) {
        const { docs } = await payload.find({
          collection,
          select: { legacyId: true, legacyData: true },
          depth: 0,
          limit: 10,
          overrideAccess: false,
          req: clientReq(),
        })

        expect(docs.length, collection).toBeGreaterThan(0)
        for (const doc of docs) expect(doc.legacyData, collection).toBeUndefined()
        // `legacyId` carries no lock, so the refusal is the column rather than
        // a read that failed.
        expect(
          docs.map((doc) => doc.legacyId),
          collection,
        ).toContain(legacyId)
        expect(JSON.stringify(docs), collection).not.toContain(IMPORTED_EMAIL)
      }
    })

    it('cannot filter on the column either, so it is no character-at-a-time oracle', async () => {
      // A read lock removes the path from a `where` too, which a field
      // `afterRead` hook does not (`docs/rules/access.md`). Nothing bounds a
      // client's `where`.
      await expect(
        payload.find({
          collection: 'events',
          where: { legacyData: { contains: 'imported-contact' } },
          // The usage plugin refuses a client read naming no `select` with a
          // 400, ahead of access, so this one names the minimum.
          select: idOnlySelect(),
          depth: 0,
          overrideAccess: false,
          req: clientReq(),
        }),
      ).rejects.toThrow(/cannot be queried/i)

      // Non-vacuity: an admin names the same path and gets past validation.
      const refusal = await payload
        .find({
          collection: 'events',
          where: { legacyData: { contains: 'imported-contact' } },
          depth: 0,
          overrideAccess: false,
          req: managerReq(admin),
        })
        .then(
          () => '',
          (error: Error) => error.message,
        )
      expect(refusal).not.toMatch(/cannot be queried/i)
    })
  })

  describe('a non-admin manager', () => {
    it('reads no legacyData on an event or a region it manages', async () => {
      for (const collection of ['events', 'regions'] as const) {
        const row = await payload.findByID({
          collection,
          id: rows[collection]!,
          depth: 0,
          overrideAccess: false,
          req: managerReq(regionManager),
        })

        expect(row.legacyData, collection).toBeUndefined()
        expect(row.legacyId, collection).toBeGreaterThan(0)
      }
    })

    it('reads no legacyData on a service it is listed on', async () => {
      const row = await payload.findByID({
        collection: 'clients',
        id: client.id,
        depth: 0,
        overrideAccess: false,
        req: managerReq(regionManager),
      })

      expect(row.label).toBe('Atlas Widget Key')
      expect(row.legacyId).toBe(9004)
      expect(row.legacyData).toBeUndefined()
    })

    it('reads no legacyData on its own managers row, which it used to', async () => {
      // `lockManagerFieldReads` gave the column `selfOrAdminFieldAccess`, so the
      // holder read their own imported row until the factory lock outranked it.
      const own = await payload.findByID({
        collection: 'managers',
        id: regionManager.id,
        depth: 0,
        overrideAccess: false,
        req: managerReq(regionManager),
      })

      expect(own.email).toBe('legacy-region-manager@example.com')
      expect(own.legacyId).toBe(9001)
      expect(own.legacyData).toBeUndefined()
    })

    it('cannot plant one on a row it creates either', async () => {
      // `create` takes its own access key, and a refused field is stripped from
      // the patch — so without this the column would hold forged provenance
      // nobody may read and no later write may correct.
      const planted = await payload.create({
        collection: 'events',
        data: createData<'events'>({
          title: 'Planted Class',
          languages: ['en'],
          manager: regionManager.id,
          region: region.id,
          verificationStage: 'verified',
          inactive: true,
          allowContact: true,
          contactName: 'Planted Contact',
          contactPhone: '+1-555-0101',
          legacyData: { contact_email: 'attacker@example.com' },
        }),
        // `EVENT_MACHINE` opens a class at `verified`; the actor is the fixture's.
        context: withActor(undefined, EVENT_MACHINE, 'import'),
        overrideAccess: false,
        req: managerReq(regionManager),
      })

      const stored = await payload.findByID({
        collection: 'events',
        id: planted.id,
        depth: 0,
        overrideAccess: true,
      })
      expect(stored.legacyData).toBeFalsy()
    })

    it('cannot write the column it may not read', async () => {
      // Payload strips a field its `access.update` refuses rather than erroring,
      // so the stored row is what says whether the write took.
      await payload.update({
        collection: 'events',
        id: event.id,
        data: { legacyData: { contact_email: 'attacker@example.com' } },
        overrideAccess: false,
        req: managerReq(regionManager),
      })

      const stored = await payload.findByID({
        collection: 'events',
        id: event.id,
        depth: 0,
        overrideAccess: true,
      })
      expect(stored.legacyData).toMatchObject({ contact_email: IMPORTED_EMAIL })
    })
  })

  describe('an admin', () => {
    it('still reads the column on every collection that declares it', async () => {
      // The non-vacuity for every refusal above: each row really stores a value,
      // and an access-checked read is what hands it over.
      const read = await Promise.all(
        Object.entries(rows).map(([collection, id]) =>
          payload.findByID({
            collection: collection as 'events',
            id,
            depth: 0,
            overrideAccess: false,
            req: managerReq(admin),
          }),
        ),
      )

      for (const row of read) {
        expect(row.legacyData).toMatchObject({ contact_email: IMPORTED_EMAIL })
      }
    })
  })
})
