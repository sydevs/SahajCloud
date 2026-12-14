/**
 * `legacyData` is readable by admins alone, on every collection declaring it
 * (#1231).
 *
 * The column is the Atlas import's source row verbatim — a contact's name,
 * phone number and email address among them — and carried no field `read`
 * access at all. Three readers took it: the published `sahaj-atlas-client`
 * key, whose value sits in every host page, over `events` and `regions`; the
 * same key over its own `clients` row, which self-access answers before the
 * restriction check; and every non-admin manager, their own `managers` row
 * included.
 *
 * ⚠ **Every case reads the column back through `overrideAccess: false`**, never
 * `hasPermission`: the `managers` hole #908 closed was open while a permission
 * check answered "denied", because a collection's own `access` outranks the
 * generated one. The admin cases are the non-vacuity for every refusal — each
 * fixture row really does store a value.
 *
 * ⚠ **A client read is refused for two reasons, and only one is this
 * ticket's.** The usage plugin rejects a client read carrying no `select` with
 * a 400 before access runs, so every client read here names its columns.
 *
 * The two client self-reads — `GET /api/clients/me` and
 * `POST /api/clients/refresh-token` — are in `clients-access.int.spec.ts`,
 * which already drives both over real REST against the #822 locks.
 */
import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Client, Event, Manager, Region, User } from '@/payload-types'
import { readLockOf } from '@/plugins/access'

import { testData } from '../utils/testData'
import { createClientAuthenticatedRequest, createTestEnvironment } from '../utils/testHelpers'

/** The key the widget ships in every host page. */
const ATLAS_API_KEY = 'atlas-widget-key-for-legacy-data-spec'
/** The address inside each imported row, and the one value no refusal may leak. */
const IMPORTED_EMAIL = 'imported-contact@example.com'
/** The five collections that spread `legacyMigrationFields()`. */
const COLLECTIONS = ['clients', 'events', 'managers', 'regions', 'users'] as const

const importRow = (sourceId: number) => ({
  source_id: sourceId,
  contact_name: 'Imported Contact',
  contact_email: IMPORTED_EMAIL,
  contact_phone: '+15550000002',
})

describe('legacyData access (#1231)', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let admin: Manager
  type AuthManager = Awaited<ReturnType<typeof testData.authUser>>
  /** Listed on the region below, so the Atlas roles derive — never an admin. */
  let regionManager: AuthManager
  let client: Client
  let event: Event
  let region: Region
  let registrant: User

  /** A published client key, as API-key auth builds one. */
  const clientReq = (): PayloadRequest =>
    ({
      ...createClientAuthenticatedRequest(client.id, ATLAS_API_KEY, ['sahaj-atlas-client']),
      payload,
      routeParams: {},
      context: {},
    }) as unknown as PayloadRequest

  const managerReq = (manager: Manager | AuthManager): PayloadRequest =>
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
      legacyData: importRow(9001),
    })
    region = await testData.createRegion(payload, {
      name: 'Legacy City',
      managers: [listed.id],
      legacyId: 9002,
      legacyData: importRow(9002),
    })
    // The listing is the role, so the manager is re-read once it exists.
    regionManager = await testData.authUser(payload, listed)

    event = await testData.createEvent(payload, {
      title: 'Legacy Class',
      region: region.id,
      manager: listed.id,
      _status: 'published',
      legacyId: 9003,
      legacyData: importRow(9003),
    })
    client = await testData.createClient(payload, listed.id, {
      label: 'Atlas Widget Key',
      roles: ['sahaj-atlas-client'],
      apiKey: ATLAS_API_KEY,
      legacyId: 9004,
      legacyData: importRow(9004),
    })
    registrant = await payload.create({
      collection: 'users',
      data: {
        name: 'Legacy Registrant',
        email: 'legacy-registrant@example.com',
        legacyId: 9005,
        legacyData: importRow(9005),
      },
    })
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('the five collections', () => {
    it('each declare the column, and each fixture row stores a value', async () => {
      // Non-vacuity for every refusal below, which would pass against a column
      // nobody declared or a row nobody filled.
      for (const slug of COLLECTIONS) {
        const names = payload.collections[slug].config.flattenedFields.map((field) => field.name)
        expect(names, slug).toContain('legacyData')
      }

      const rows = await Promise.all([
        payload.findByID({ collection: 'clients', id: client.id, overrideAccess: true }),
        payload.findByID({ collection: 'events', id: event.id, overrideAccess: true }),
        payload.findByID({ collection: 'managers', id: regionManager.id, overrideAccess: true }),
        payload.findByID({ collection: 'regions', id: region.id, overrideAccess: true }),
        payload.findByID({ collection: 'users', id: registrant.id, overrideAccess: true }),
      ])
      for (const row of rows)
        expect(row.legacyData).toMatchObject({ contact_email: IMPORTED_EMAIL })
    })

    it('answer "no" to a non-admin manager and "yes" to an admin, on every one', async () => {
      // ⚠ The lock is EVALUATED, not counted: a `read` that is a function and
      // wide open carries a lock and leaks anyway (#908). This is the only
      // case covering `users`, which a non-admin manager cannot read at all.
      const evaluate = async (slug: (typeof COLLECTIONS)[number], req: PayloadRequest) => {
        const field = payload.collections[slug].config.flattenedFields.find(
          (candidate) => candidate.name === 'legacyData',
        )
        const lock = readLockOf(field!)
        if (!lock) return true
        return lock({ id: undefined, data: {}, doc: {} as never, siblingData: {}, req })
      }

      for (const slug of COLLECTIONS) {
        expect(await evaluate(slug, managerReq(regionManager)), slug).toBe(false)
        expect(await evaluate(slug, managerReq(admin)), slug).toBe(true)
      }
    })
  })

  describe('a published client key', () => {
    it('gets no legacyData from events or regions, even asking for it by name', async () => {
      for (const collection of ['events', 'regions'] as const) {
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
        // `legacyId` is the source row's primary key and keeps no lock, so the
        // refusal above is the column and not the whole Legacy section.
        expect(docs.some((doc) => doc.legacyId === (collection === 'events' ? 9003 : 9002))).toBe(
          true,
        )
        expect(JSON.stringify(docs)).not.toContain(IMPORTED_EMAIL)
      }
    })

    it('cannot filter on the column either, so it is no character-at-a-time oracle', async () => {
      // A read lock removes the path from a `where` — `hasReadAccessToQueryPath`
      // resolves the field's own `read` — which a field `afterRead` hook does
      // not (`docs/rules/access.md`). Nothing bounds a client's `where`, so
      // without the lock this probes the column a character at a time.
      await expect(
        payload.find({
          collection: 'events',
          where: { legacyData: { contains: 'imported-contact' } },
          // `select` and `depth` keep the usage plugin's own 400s out of the
          // way, so the rejection is the query validator's refusal.
          select: { legacyId: true },
          depth: 0,
          overrideAccess: false,
          req: clientReq(),
        }),
      ).rejects.toThrow(/cannot be queried/i)

      // Non-vacuity: an admin names the same path and gets past validation —
      // the driver then refuses `contains` on a jsonb column, which is a
      // different failure. So the refusal above is the lock, not a column
      // nobody can name.
      const admins = await payload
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
      expect(admins).not.toMatch(/cannot be queried/i)
    })
  })

  describe('a non-admin manager', () => {
    it('reads no legacyData on an event or a region it manages', async () => {
      for (const [collection, id] of [
        ['events', event.id],
        ['regions', region.id],
      ] as const) {
        const row = await payload.findByID({
          collection,
          id,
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

    it('reads no registrant at all, so the column there is closed by the collection', async () => {
      await expect(
        payload.find({
          collection: 'users',
          overrideAccess: false,
          req: managerReq(regionManager),
        }),
      ).rejects.toThrow()
    })
  })

  describe('an admin', () => {
    it('still reads the column on every collection that declares it', async () => {
      const rows = await Promise.all(
        (
          [
            ['clients', client.id],
            ['events', event.id],
            ['managers', regionManager.id],
            ['regions', region.id],
            ['users', registrant.id],
          ] as const
        ).map(([collection, id]) =>
          payload.findByID({
            collection,
            id,
            depth: 0,
            overrideAccess: false,
            req: managerReq(admin),
          }),
        ),
      )

      for (const row of rows) {
        expect(row.legacyData).toMatchObject({ contact_email: IMPORTED_EMAIL })
      }
    })
  })
})
