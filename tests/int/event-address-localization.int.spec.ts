import type { Payload } from 'payload'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { LocalizeEventAddress } from '@/jobs/LocalizeEventAddress/LocalizeEventAddress'
import type { Event } from '@/payload-types'

import { runTaskHandler } from '../utils/taskRunner'
import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

const MAPBOX_ID = 'dXJuOm1ieGFkcjp0dmVyc2theWE'

/** A Geocoding v6 answer for the address, in whichever language was asked first. */
function mapboxAnswer(url: string) {
  const language = new URL(url).searchParams.get('language')
  const street = language === 'ru' ? 'Тверская улица, 1' : 'Tverskaya Street 1'
  const city = language === 'ru' ? 'Москва' : 'Moscow'
  return {
    features: [
      {
        properties: {
          mapbox_id: MAPBOX_ID,
          name: street,
          context: {
            address: { name: street },
            place: { name: city, translations: { de: { language: 'de', name: 'Moskau' } } },
          },
        },
        geometry: { coordinates: [37.61, 55.75] },
      },
    ],
  }
}

const ADDRESS = {
  mapboxId: MAPBOX_ID,
  street: 'Tverskaya Street 1',
  city: 'Moscow',
  country: 'RU',
  latitude: 55.75,
  longitude: 37.61,
}

describe('event address localization', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
  })
  afterAll(async () => cleanup())

  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN', 'test-token')
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: unknown) => ({
        ok: true,
        status: 200,
        json: async () => mapboxAnswer(String(input)),
      })),
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  const offlineEvent = (overrides: Record<string, unknown> = {}) =>
    testData.createEvent(payload, {
      eventType: 'offline',
      languages: ['ru'],
      address: ADDRESS,
      _status: 'published',
      ...overrides,
    } as never)

  const queuedFor = async (eventId: number) => {
    const { docs } = await payload.find({
      collection: 'payload-jobs',
      where: { taskSlug: { equals: 'localizeEventAddress' } },
      limit: 100,
      sort: 'createdAt',
      depth: 0,
    })
    return docs.filter((job) => (job.input as { eventId?: number }).eventId === eventId)
  }

  const readIn = async (id: number, locale: 'de' | 'en' | 'fr' | 'ru') =>
    (await payload.findByID({ collection: 'events', id, locale, depth: 0 })) as Event

  it('names a published class in every locale from Mapbox', async () => {
    const event = await offlineEvent()
    const [job] = await queuedFor(event.id)
    expect(job?.input).toMatchObject({ eventId: event.id, sourceLocale: 'en', copySource: false })

    const { outcome } = await runTaskHandler(LocalizeEventAddress, {
      payload,
      input: { eventId: event.id, sourceLocale: 'en' },
    })
    expect(outcome).toBe('localized')

    const ru = await readIn(event.id, 'ru')
    expect(ru.address?.street).toBe('Тверская улица, 1')
    expect(ru.address?.city).toBe('Москва')
    const de = await readIn(event.id, 'de')
    expect(de.address?.street).toBe('Tverskaya Street 1')
    expect(de.address?.city).toBe('Moskau')
    expect((await readIn(event.id, 'fr')).address?.city).toBe('Moscow')
  })

  it('names a scheduled class, whose duplicate check reads the street every locale writes', async () => {
    const event = await offlineEvent({
      inactive: false,
      schedule: { firstDate: '2030-04-01T18:00:00.000Z', firstDate_tz: 'Europe/Moscow' },
    })
    const { outcome } = await runTaskHandler(LocalizeEventAddress, {
      payload,
      input: { eventId: event.id, sourceLocale: 'en' },
    })
    expect(outcome).toBe('localized')
    expect((await readIn(event.id, 'ru')).address?.street).toBe('Тверская улица, 1')
  })

  it('asks for no street in a language no locale has, each request a permanent geocode', async () => {
    const event = await offlineEvent({ languages: ['ru', 'hi'] })
    await runTaskHandler(LocalizeEventAddress, {
      payload,
      input: { eventId: event.id, sourceLocale: 'en' },
    })

    const asked = vi
      .mocked(fetch)
      .mock.calls.map(([url]) => new URL(String(url)).searchParams.get('language'))
    expect(asked).toContain('ru')
    expect(asked.filter((languages) => languages?.includes('hi'))).toEqual([])
  })

  it('leaves a draft alone until it is published', async () => {
    const event = await offlineEvent({ _status: 'draft' })
    expect(await queuedFor(event.id)).toHaveLength(0)
    const { outcome } = await runTaskHandler(LocalizeEventAddress, {
      payload,
      input: { eventId: event.id, sourceLocale: 'en' },
    })
    expect(outcome).toBe('skipped')

    await payload.update({ collection: 'events', id: event.id, data: { _status: 'published' } })
    expect(await queuedFor(event.id)).toHaveLength(1)
  })

  it('copies a street typed over the Mapbox answer into every locale', async () => {
    const event = await offlineEvent()
    await runTaskHandler(LocalizeEventAddress, {
      payload,
      input: { eventId: event.id, sourceLocale: 'en' },
    })

    await payload.update({
      collection: 'events',
      id: event.id,
      locale: 'en',
      data: { address: { ...ADDRESS, street: 'Tverskaya Street 1, flat 4' } },
    })
    const jobs = await queuedFor(event.id)
    expect(jobs.at(-1)?.input).toMatchObject({ copySource: true, sourceLocale: 'en' })

    await runTaskHandler(LocalizeEventAddress, {
      payload,
      input: { eventId: event.id, sourceLocale: 'en', copySource: true },
    })
    expect((await readIn(event.id, 'ru')).address?.street).toBe('Tverskaya Street 1, flat 4')
  })

  it('queues nothing for a save that leaves the address and languages alone', async () => {
    const event = await offlineEvent()
    const before = (await queuedFor(event.id)).length
    await payload.update({ collection: 'events', id: event.id, data: { contactName: 'Someone' } })
    expect(await queuedFor(event.id)).toHaveLength(before)
  })

  describe('a typed town is named where Mapbox knows it near the pin', () => {
    const KARWAR = 'mbx-place-karwar'

    /** Karwar, in Karnataka, for a lookup by name and for one by its own id. */
    const karwar = {
      features: [
        {
          properties: {
            mapbox_id: KARWAR,
            feature_type: 'place',
            name: 'Karwar',
            context: {
              place: {
                mapbox_id: KARWAR,
                name: 'Karwar',
                translations: { kn: { language: 'kn', name: 'ಕಾರವಾರ' } },
              },
              region: { name: 'Karnataka', region_code: 'KA' },
              country: { name: 'India', country_code: 'IN' },
            },
          },
          geometry: { coordinates: [74.12, 14.81] },
        },
      ],
    }

    const typedEvent = (latitude: number) =>
      offlineEvent({
        languages: ['kn', 'en'],
        address: {
          mapboxId: `manual-typed-${Date.now()}-${latitude}`,
          street: 'M. G. Road, Karwar',
          city: 'Karwar',
          region: 'Karnataka',
          country: 'IN',
          latitude,
          longitude: 74.12,
        },
      })

    beforeEach(() => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => ({ ok: true, status: 200, json: async () => karwar })),
      )
    })

    it('names the town in every locale, dropping it from the end of the typed street there', async () => {
      const event = await typedEvent(14.815)
      const { outcome } = await runTaskHandler(LocalizeEventAddress, {
        payload,
        input: { eventId: event.id, sourceLocale: 'en', copySource: true },
      })
      expect(outcome).toBe('town')
      const kn = (await payload.findByID({
        collection: 'events',
        id: event.id,
        locale: 'kn',
      })) as Event
      expect(kn.address?.city).toBe('ಕಾರವಾರ')
      expect(kn.address?.street).toBe('M. G. Road')
      const en = await readIn(event.id, 'en')
      expect(en.address).toMatchObject({ street: 'M. G. Road, Karwar', city: 'Karwar' })
    })

    it('copies a town Mapbox places too far from the pin to be the same one', async () => {
      const event = await typedEvent(16.5)
      const { outcome } = await runTaskHandler(LocalizeEventAddress, {
        payload,
        input: { eventId: event.id, sourceLocale: 'en', copySource: true },
      })
      expect(outcome).toBe('copied')
      const kn = (await payload.findByID({
        collection: 'events',
        id: event.id,
        locale: 'kn',
      })) as Event
      expect(kn.address?.city).toBe('Karwar')
    })
  })
})
