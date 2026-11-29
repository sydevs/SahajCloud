import type { Payload, PayloadRequest } from 'payload'

import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { eventsGeoJson } from '@/collections/Events/endpoints/geojson'
import type { EventFeature } from '@/collections/Events/endpoints/responseTypes'

import { expectEventWriteRefused, storeEventOverImageLimit } from '../utils/storeInvalidEvent'
import { createData, testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

type TestUser = { id: number | string; collection: string; enabled?: boolean; roles?: string[] }

const FUTURE_ONE_OFF = {
  firstDate: '2027-01-06T10:00:00.000Z',
  firstDate_tz: 'Europe/London',
} as const

describe('registrationsFull signal (#599)', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let managerId: number
  let regionId: number
  let userId: number
  let client: TestUser

  // One region, all online: the duplicate-class rule keys the fixtures apart on
  // start time alone, so each event starts a minute after the last.
  let startSlot = 0
  async function createEvent(overrides: Record<string, unknown>): Promise<number> {
    startSlot += 1
    const event = await payload.create({
      collection: 'events',
      overrideAccess: true,
      data: createData<'events'>({
        title: 'Fullness Event',
        languages: ['en'],
        eventType: 'online',
        onlineUrl: 'https://example.com/meet',
        registrationMode: 'sahaj-atlas',
        manager: managerId,
        region: regionId,
        schedule: {
          ...FUTURE_ONE_OFF,
          firstDate: new Date(
            Date.parse(FUTURE_ONE_OFF.firstDate) + startSlot * 60_000,
          ).toISOString(),
        },
        _status: 'published',
        ...overrides,
      }),
    })
    return event.id
  }

  async function addRegistration(eventId: number): Promise<number> {
    const reg = await payload.create({
      collection: 'user-submissions',
      overrideAccess: true,
      data: {
        type: 'registration',
        event: eventId,
        user: userId,
        uuid: randomUUID(),
      } as never,
    })
    return reg.id
  }

  /** Re-read the stored flag as admin. */
  async function fullFlag(eventId: number): Promise<unknown> {
    const event = await payload.findByID({
      collection: 'events',
      id: eventId,
      depth: 0,
      overrideAccess: true,
    })
    return event.registrationsFull
  }

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup

    const manager = await testData.createManager(payload, {
      name: 'Full Manager',
      email: 'full-manager@example.com',
    })
    managerId = manager.id
    const clientDoc = await testData.createClient(payload, managerId, {
      label: 'Atlas Fullness Client',
      roles: ['sahaj-atlas-client'],
    })
    client = {
      id: clientDoc.id,
      collection: 'clients',
      enabled: true,
      roles: ['sahaj-atlas-client'],
    }
    // Only a country may be parentless (`requireParent`).
    const fullCountry = await payload.create({
      collection: 'regions',
      overrideAccess: true,
      data: { name: 'Fullland', level: 'country', mapboxId: 'full-country', slug: 'full' },
    })
    const region = await payload.create({
      collection: 'regions',
      overrideAccess: true,
      data: {
        name: 'Full City',
        level: 'city',
        mapboxId: 'full-city',
        slug: 'full-city',
        parent: fullCountry.id,
      },
    })
    regionId = region.id
    const user = await payload.create({
      collection: 'users',
      overrideAccess: true,
      data: { name: 'Reg User', email: 'fullness-reg@example.com' },
    })
    userId = user.id
  })

  afterAll(async () => {
    await cleanup()
  })

  it('starts false for a fresh atlas event with a limit and no registrations', async () => {
    const id = await createEvent({ registrationLimit: 2 })
    expect(await fullFlag(id)).toBeFalsy()
  })

  it('flips true when the count reaches the limit and false again when it drops', async () => {
    const id = await createEvent({ registrationLimit: 2 })
    await addRegistration(id)
    expect(await fullFlag(id)).toBeFalsy() // 1 of 2

    const secondReg = await addRegistration(id)
    expect(await fullFlag(id)).toBe(true) // 2 of 2

    await payload.delete({ collection: 'user-submissions', id: secondReg, overrideAccess: true })
    expect(await fullFlag(id)).toBeFalsy() // back to 1 of 2 → a spot freed
  })

  it('is never full for a blank (unlimited) limit, however many register', async () => {
    const id = await createEvent({ registrationLimit: null })
    await addRegistration(id)
    await addRegistration(id)
    await addRegistration(id)
    expect(await fullFlag(id)).toBeFalsy()
  })

  it('is never full for external registration mode', async () => {
    const id = await createEvent({ registrationMode: 'external', registrationLimit: 1 })
    await addRegistration(id)
    await addRegistration(id)
    expect(await fullFlag(id)).toBeFalsy()
  })

  it('recomputes when a manager changes the limit, and clears when it is blanked', async () => {
    const id = await createEvent({ registrationLimit: null })
    await addRegistration(id)
    await addRegistration(id)
    expect(await fullFlag(id)).toBeFalsy() // unlimited → not full

    // Lower the limit below the current count → becomes full.
    await payload.update({
      collection: 'events',
      id,
      data: { registrationLimit: 2 },
      overrideAccess: true,
    })
    expect(await fullFlag(id)).toBe(true)

    // Blank the limit → unlimited again → clears.
    await payload.update({
      collection: 'events',
      id,
      data: { registrationLimit: null },
      overrideAccess: true,
    })
    expect(await fullFlag(id)).toBeFalsy()
  })

  describe('client read surfaces', () => {
    it('lets sahaj-atlas-client select the boolean on a by-id read (no raw count leaked)', async () => {
      const id = await createEvent({ registrationLimit: 1 })
      await addRegistration(id)

      const doc = await payload.findByID({
        collection: 'events',
        id,
        depth: 0,
        select: { registrationsFull: true },
        overrideAccess: false,
        user: client as unknown as PayloadRequest['user'],
      })
      expect(doc.registrationsFull).toBe(true)
      // A boolean signal, never a number — raw registration counts stay private.
      expect(typeof doc.registrationsFull).toBe('boolean')
    })

    it('exposes registrationsFull on the geojson feed', async () => {
      const id = await createEvent({ registrationLimit: 1 })
      await addRegistration(id)

      const req = {
        payload,
        query: { select: { registrationsFull: true }, depth: 1 },
        headers: new Headers(),
        routeParams: {},
        user: client,
      } as unknown as PayloadRequest
      const response = (await eventsGeoJson.handler(req)) as Response
      const body = (await response.json()) as { features: EventFeature[] }

      const feature = body.features.find((f) => f.id === id)
      expect(feature?.properties.registrationsFull).toBe(true)
    })
  })

  describe('an event whose stored data fails a field validator (#842)', () => {
    it('accepts the registration that takes the last seat, and flips the flag', async () => {
      const id = await createEvent({ registrationLimit: 1 })
      // The seed leaves the schedule and the contact fields alone, so the
      // registration gate is unaffected by it.
      await storeEventOverImageLimit(payload, id)
      await expectEventWriteRefused(payload, id, { registrationsFull: true }, /Images/i)

      // Before the fix this threw inside an unguarded afterChange hook, which
      // killed the visitor's transaction: the registration was rolled back and
      // the flag never flipped, so the widget kept showing the event as open.
      const regId = await addRegistration(id)
      expect(regId).toBeTruthy()

      expect(await fullFlag(id)).toBe(true)
      const stored = await payload.findByID({
        collection: 'user-submissions',
        id: regId,
        overrideAccess: true,
      })
      expect(stored.id).toBe(regId)
    })
  })
})
