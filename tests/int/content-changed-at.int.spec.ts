/**
 * `contentChangedAt` (#1427) through each write path that makes a class or a region visible.
 * The sitemap half is in `tests/int/atlas-sitemap.int.spec.ts`.
 */
import type { Payload } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { Event } from '@/payload-types'

import { createData, testData, type FixtureOverrides } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

const KEPT = '2026-12-01T00:00:00.000Z'

describe('contentChangedAt', () => {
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

    it('keeps the date a fixture entry names, and records no change for one that names none', async () => {
      const fixture = { fixture: true }
      const named = await createEvent({ title: 'Named class', contentChangedAt: KEPT }, fixture)
      const unnamed = await createEvent({ title: 'Unnamed class' }, fixture)
      expect(await dateOf('events', named)).toBe(KEPT)
      expect(await dateOf('events', unnamed)).toBeNull()
    })
  })
})
