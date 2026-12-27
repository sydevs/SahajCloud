import { createLocalReq, type Payload } from 'payload'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { autoEventTitle } from '@/lib/eventTitle/autoTitle'
import type { Region } from '@/payload-types'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

const KARWAR = 'dXJuOm1ieHBsYzpBVHVJYXc'

/** A name and a place of its own per region: the slug and the `mapboxId` are both unique. */
const named = (name: string) => `${name} ${Math.random().toString(36).slice(2, 8)}`
const karwarId = () => `${KARWAR}-${Math.random().toString(36).slice(2, 8)}`

/** Karwar answered for its own id, with its own translations on its own layer. */
function mapboxAnswer(url: string) {
  return {
    features: [
      {
        properties: {
          mapbox_id: new URL(url).searchParams.get('q'),
          feature_type: 'place',
          name: 'Karwar',
          context: {
            place: {
              name: 'Karwar',
              translations: {
                kn: { language: 'kn', name: 'ಕಾರವಾರ' },
                hi: { language: 'hi', name: 'कारवार' },
              },
            },
          },
        },
        geometry: { coordinates: [74.12, 14.81] },
      },
    ],
  }
}

describe('region names on the atlas', () => {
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

  const refreshes = async () =>
    (
      await payload.count({
        collection: 'payload-jobs',
        where: { taskSlug: { equals: 'refreshEventLabels' } },
      })
    ).totalDocs

  const placeNameIn = async (id: number, locale: 'en' | 'en-AU' | 'fr' | 'kn') =>
    (
      (await payload.findByID({
        collection: 'regions',
        id,
        locale,
        fallbackLocale: false,
        depth: 0,
      })) as Region
    ).placeName ?? null

  it("names a new region on the atlas in every locale from the save's one lookup", async () => {
    const parent = await testData.createRegion(payload, { level: 'country' })
    vi.mocked(fetch).mockClear()
    const region = await testData.createRegion(payload, {
      name: 'Karwar Town',
      mapboxId: karwarId(),
      parent: parent.id,
    })
    // The point and the names come from one request.
    expect(fetch).toHaveBeenCalledTimes(1)

    expect(await placeNameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
    expect(await placeNameIn(region.id, 'en')).toBe('Karwar')
    expect(await placeNameIn(region.id, 'en-AU')).toBe('Karwar')
    // No French name at Mapbox: a read falls back to English.
    expect(await placeNameIn(region.id, 'fr')).toBeNull()
    const after = await payload.findByID({ collection: 'regions', id: region.id, depth: 0 })
    expect(after.name).toBe('Karwar Town')
    // The adapter's own write would have emptied the breadcrumbs, and the path with them.
    expect(after.breadcrumbs).toHaveLength(2)
  })

  it('keeps the names through a level change Mapbox is down for', async () => {
    const parent = await testData.createRegion(payload, { level: 'country' })
    const region = await testData.createRegion(payload, {
      name: named('Karwar'),
      level: 'city',
      mapboxId: karwarId(),
      parent: parent.id,
    })
    vi.mocked(fetch).mockRejectedValue(new Error('Mapbox is down'))
    const queuedAtStart = await refreshes()

    await payload.update({ collection: 'regions', id: region.id, data: { level: 'region' } })
    expect(await placeNameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
    // Its name on the atlas did not change, so no class label needs restamping.
    expect(await refreshes()).toBe(queuedAtStart)
  })

  it('leaves a manual place unnamed, asking Mapbox nothing, and names a new place, restamping labels', async () => {
    vi.mocked(fetch).mockClear()
    const region = await testData.createRegion(payload, { name: 'Hand Placed' })
    expect(fetch).not.toHaveBeenCalled()
    expect(await placeNameIn(region.id, 'kn')).toBeNull()

    const queuedAtStart = await refreshes()
    await payload.update({ collection: 'regions', id: region.id, data: { mapboxId: karwarId() } })
    expect(await placeNameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
    expect(await refreshes()).toBe(queuedAtStart + 1)
  })

  it('keeps the atlas name through a rename, and refreshes the labels it titles', async () => {
    const region = await testData.createRegion(payload, {
      name: named('Karwar Town'),
      mapboxId: karwarId(),
    })
    const queuedAtStart = await refreshes()

    await payload.update({ collection: 'regions', id: region.id, data: { name: named('Karwar') } })
    expect(await refreshes()).toBe(queuedAtStart + 1)
    expect(await placeNameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
  })

  it("titles an online class with the region's atlas name, else its own name", async () => {
    const region = await testData.createRegion(payload, {
      name: named('Karwar Town'),
      mapboxId: karwarId(),
    })
    const manual = await testData.createRegion(payload, { name: named('Hand Placed') })
    const req = await createLocalReq({}, payload)
    expect(await autoEventTitle({ region: region.id, req, locale: 'kn' })).toContain('ಕಾರವಾರ')
    // French falls back to Mapbox's English name, never the region's own.
    expect(await autoEventTitle({ region: region.id, req, locale: 'fr' })).toMatch(/Karwar$/)
    expect(await autoEventTitle({ region: manual.id, req, locale: 'kn' })).toContain(manual.name)
  })
})
