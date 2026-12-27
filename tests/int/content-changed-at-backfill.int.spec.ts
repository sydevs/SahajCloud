/**
 * `contentChangedAt` on every page (#1427): the backfill that dates the rows older than the
 * column by their own `createdAt`, and each write path that makes a class or a region visible.
 * The sitemap half is in `tests/int/atlas-sitemap.int.spec.ts`.
 */
import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { up } from '@/migrations/20261218_150500_backfill_content_changed_at'
import type { Event } from '@/payload-types'

import { createData, testData, type FixtureOverrides } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

const KEPT = '2026-12-01T00:00:00.000Z'

describe('contentChangedAt on every page', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let managerId: number
  let country: number
  let city: number
  let street = 0

  const createEvent = (
    overrides: FixtureOverrides<Event> = {},
    context: Record<string, unknown> = {},
  ) =>
    payload
      .create({
        collection: 'events',
        overrideAccess: true,
        context,
        data: createData<'events'>({
          title: 'Dated class',
          languages: ['en'],
          registrationMode: 'sahaj-atlas',
          manager: managerId,
          schedule: {
            firstDate: '2026-01-06T10:00:00.000Z',
            firstDate_tz: 'Europe/London',
            recurrenceType: 'WEEKLY',
            interval: 1,
            weekdays: ['MO'],
          },
          eventType: 'offline',
          region: city,
          address: {
            street: `${(street += 1)} Dated St`,
            city: 'Amsterdam',
            country: 'NL',
            latitude: 52.37,
            longitude: 4.89,
          },
          _status: 'published',
          ...overrides,
        }),
      })
      .then((doc) => doc.id)

  const dateOf = async (collection: 'events' | 'regions', id: number) =>
    (
      await payload.findByID({
        collection,
        id,
        depth: 0,
        draft: false,
        overrideAccess: true,
      })
    ).contentChangedAt

  const createdAtOf = async (collection: 'events' | 'regions', id: number) =>
    (await payload.findByID({ collection, id, depth: 0, overrideAccess: true })).createdAt

  /** Written beneath the hooks, as a row older than the column is. */
  const blank = (table: 'events' | 'regions', id: number) =>
    withSchema(payload, async (tx) => {
      await tx.execute(
        sql`UPDATE ${sql.identifier(table)} SET "content_changed_at" = NULL WHERE "id" = ${id}`,
      )
      if (table === 'events') {
        await tx.execute(
          sql`UPDATE "_events_v" SET "version_content_changed_at" = NULL WHERE "parent_id" = ${id}`,
        )
      }
    })

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    managerId = (
      await testData.createManager(payload, {
        name: 'Dated Manager',
        email: 'dated-manager@example.com',
      })
    ).id
    country = await testData.createRegionNode(payload, {
      prefix: 'dated',
      slug: 'dated-land',
      level: 'country',
    })
    city = await testData.createRegionNode(payload, {
      prefix: 'dated',
      slug: 'dated-city',
      level: 'city',
      parent: country,
    })
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('the backfill migration', () => {
    it('dates a row with no date by its own createdAt, and leaves a dated one alone', async () => {
      const old = await createEvent({ title: 'Old class' })
      const dated = await createEvent({ title: 'Dated class two' })
      const oldRegion = await testData.createRegionNode(payload, {
        prefix: 'dated',
        slug: 'old-region',
        level: 'city',
        parent: country,
      })
      await blank('events', old)
      await blank('regions', oldRegion)
      await payload.update({
        collection: 'events',
        id: dated,
        data: { contentChangedAt: KEPT } as never,
        overrideAccess: true,
        context: { fixture: true },
      })
      expect(await dateOf('events', old)).toBeNull()
      expect(await dateOf('regions', oldRegion)).toBeNull()

      await withSchema(payload, (tx) => up({ db: tx } as never))

      expect(await dateOf('events', old)).toBe(await createdAtOf('events', old))
      expect(await dateOf('regions', oldRegion)).toBe(await createdAtOf('regions', oldRegion))
      expect(await dateOf('events', dated)).toBe(KEPT)
      const { rows } = await withSchema(payload, (tx) =>
        tx.execute(
          sql`SELECT "version_content_changed_at" AS "at", "version_created_at" AS "created" FROM "_events_v" WHERE "parent_id" = ${old}`,
        ),
      )
      expect(rows.length).toBeGreaterThan(0)
      for (const row of rows as { at: Date; created: Date }[]) {
        expect(new Date(row.at).getTime()).toBe(new Date(row.created).getTime())
      }
    })

    it('keeps the date a save over a backfilled row leaves, never null', async () => {
      const id = await createEvent({ title: 'Backfilled class' })
      await blank('events', id)
      await withSchema(payload, (tx) => up({ db: tx } as never))
      const backfilled = await dateOf('events', id)
      await payload.update({
        collection: 'events',
        id,
        data: { label: 'a quality count, nothing a visitor sees' } as never,
        overrideAccess: true,
      })
      expect(await dateOf('events', id)).toBe(backfilled)
    })
  })

  describe('a caller who may write the page', () => {
    const FORGED = '2000-01-01T00:00:00.000Z'

    it('never sets the date, and the hook still stamps the write', async () => {
      const user = await testData.authUser(
        payload,
        await testData.createManager(payload, { type: 'admin' }),
      )
      const as = { user, overrideAccess: false } as const
      const id = await payload
        .create({
          collection: 'events',
          ...as,
          data: createData<'events'>({
            title: 'Forged class',
            languages: ['en'],
            registrationMode: 'sahaj-atlas',
            manager: managerId,
            schedule: {
              firstDate: '2026-01-06T10:00:00.000Z',
              firstDate_tz: 'Europe/London',
              recurrenceType: 'WEEKLY',
              interval: 1,
              weekdays: ['MO'],
            },
            eventType: 'offline',
            region: city,
            address: {
              street: '77 Forged St',
              city: 'Amsterdam',
              country: 'NL',
              latitude: 52.37,
              longitude: 4.89,
            },
            _status: 'published',
            contentChangedAt: FORGED,
          }),
        })
        .then((doc) => doc.id)
      const created = await dateOf('events', id)
      expect(created).toEqual(expect.any(String))
      expect(created).not.toBe(FORGED)

      await payload.update({
        collection: 'events',
        id,
        ...as,
        data: { contentChangedAt: FORGED } as never,
      })
      expect(await dateOf('events', id)).toBe(created)
    })
  })

  describe('each way a page appears', () => {
    it('dates a class created published, and a region created', async () => {
      expect(await dateOf('events', await createEvent())).toEqual(expect.any(String))
      const region = await testData.createRegionNode(payload, {
        prefix: 'dated',
        slug: 'fresh-region',
        level: 'city',
        parent: country,
      })
      expect(await dateOf('regions', region)).toEqual(expect.any(String))
    })

    it('leaves a draft undated, and dates it on publishing', async () => {
      const id = await createEvent({ title: 'Draft class', _status: 'draft' })
      expect(await dateOf('events', id)).toBeNull()
      await payload.update({
        collection: 'events',
        id,
        data: { _status: 'published' },
        overrideAccess: true,
      })
      expect(await dateOf('events', id)).toEqual(expect.any(String))
    })

    it('dates a published row with no date by its creation on any later save', async () => {
      const id = await createEvent({ title: 'Beneath the hooks' })
      await blank('events', id)
      await payload.update({
        collection: 'events',
        id,
        data: { label: 'a quality count' } as never,
        overrideAccess: true,
      })
      expect(await dateOf('events', id)).toBe(await createdAtOf('events', id))
    })

    it('dates a class restored from a version that has none', async () => {
      const id = await createEvent({ title: 'Restored class' })
      await blank('events', id)
      const { docs } = await payload.findVersions({
        collection: 'events',
        where: { parent: { equals: id } },
        overrideAccess: true,
      })
      await payload.restoreVersion({ collection: 'events', id: docs[0].id, overrideAccess: true })
      expect(await dateOf('events', id)).toEqual(expect.any(String))
    })

    it('keeps the date a fixture entry names, and dates a class or a region that names none', async () => {
      const named = await createEvent(
        { title: 'Named class', contentChangedAt: KEPT },
        { fixture: true },
      )
      const unnamed = await createEvent({ title: 'Unnamed class' }, { fixture: true })
      const region = await payload
        .create({
          collection: 'regions',
          overrideAccess: true,
          context: { fixture: true },
          data: {
            label: 'Loaded',
            slug: 'loaded-region',
            level: 'city',
            mapboxId: 'dated-loaded',
            parent: country,
          } as never,
        })
        .then((doc) => doc.id)
      expect(await dateOf('events', named)).toBe(KEPT)
      expect(await dateOf('events', unnamed)).toEqual(expect.any(String))
      expect(await dateOf('regions', region)).toEqual(expect.any(String))
    })
  })
})
