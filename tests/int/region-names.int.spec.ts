import { createLocalReq, type Payload } from 'payload'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { autoEventTitle } from '@/lib/eventTitle/autoTitle'
import type { Region } from '@/payload-types'

import { createData, testData } from '../utils/testData'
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

describe('region names', () => {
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

  const nameIn = async (id: number, locale: 'en' | 'en-AU' | 'fr' | 'kn') =>
    (
      (await payload.findByID({
        collection: 'regions',
        id,
        locale,
        fallbackLocale: false,
        depth: 0,
      })) as Region
    ).name ?? null

  it("names a new region in every locale from the save's one lookup", async () => {
    const parent = await testData.createRegion(payload, { level: 'country' })
    vi.mocked(fetch).mockClear()
    const region = await testData.createRegion(payload, {
      label: 'Karwar Town',
      mapboxId: karwarId(),
      parent: parent.id,
    })
    // The point and the names come from one request.
    expect(fetch).toHaveBeenCalledTimes(1)

    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
    expect(await nameIn(region.id, 'en')).toBe('Karwar')
    expect(await nameIn(region.id, 'en-AU')).toBe('Karwar')
    // No French name at Mapbox: a read falls back to English.
    expect(await nameIn(region.id, 'fr')).toBeNull()
    const after = await payload.findByID({ collection: 'regions', id: region.id, depth: 0 })
    expect(after.label).toBe('Karwar Town')
    // The adapter's own write would have emptied the breadcrumbs, and the path with them.
    expect(after.breadcrumbs).toHaveLength(2)
  })

  it('names a region created with a narrow select, as the class import creates a city', async () => {
    const parent = await testData.createRegion(payload, { level: 'country' })
    const region = await payload.create({
      collection: 'regions',
      data: createData<'regions'>({
        label: named('Karwar'),
        level: 'city',
        mapboxId: karwarId(),
        parent: parent.id,
      }),
      select: { label: true },
    })
    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
  })

  it('keeps the names through a level change Mapbox is down for', async () => {
    const parent = await testData.createRegion(payload, { level: 'country' })
    const region = await testData.createRegion(payload, {
      label: named('Karwar'),
      level: 'city',
      mapboxId: karwarId(),
      parent: parent.id,
    })
    vi.mocked(fetch).mockRejectedValue(new Error('Mapbox is down'))
    const queuedAtStart = await refreshes()

    await payload.update({ collection: 'regions', id: region.id, data: { level: 'region' } })
    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
    // Its name did not change, so no class label needs restamping.
    expect(await refreshes()).toBe(queuedAtStart)
  })

  it('names a manual place by its label, asking Mapbox nothing, and names a new place, restamping labels', async () => {
    vi.mocked(fetch).mockClear()
    const region = await testData.createRegion(payload, { label: 'Hand Placed' })
    expect(fetch).not.toHaveBeenCalled()
    expect(await nameIn(region.id, 'en')).toBe('Hand Placed')
    expect(await nameIn(region.id, 'kn')).toBeNull()

    await payload.update({
      collection: 'regions',
      id: region.id,
      data: { label: 'Placed By Hand' },
    })
    expect(await nameIn(region.id, 'en')).toBe('Placed By Hand')

    const queuedAtStart = await refreshes()
    await payload.update({ collection: 'regions', id: region.id, data: { mapboxId: karwarId() } })
    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
    expect(await refreshes()).toBe(queuedAtStart + 1)
  })

  it("takes its label as a venue, and Mapbox's names again as a city", async () => {
    const country = await testData.createRegion(payload, { level: 'country' })
    const city = await testData.createRegion(payload, { level: 'city', parent: country.id })
    const label = named('Karwar Hall')
    const region = await testData.createRegion(payload, {
      label,
      level: 'city',
      mapboxId: karwarId(),
      parent: country.id,
    })
    const move = (level: 'city' | 'venue', parent: number) =>
      payload.update({ collection: 'regions', id: region.id, data: { level, parent } })

    await move('venue', city.id)
    expect(await nameIn(region.id, 'en')).toBe(label)
    expect(await nameIn(region.id, 'kn')).toBeNull()

    await move('city', country.id)
    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
  })

  it("keeps Mapbox's names through a new label, restamping no class label", async () => {
    const region = await testData.createRegion(payload, {
      label: named('Karwar Town'),
      mapboxId: karwarId(),
    })
    const queuedAtStart = await refreshes()

    await payload.update({ collection: 'regions', id: region.id, data: { label: named('Karwar') } })
    expect(await refreshes()).toBe(queuedAtStart)
    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
  })

  it('dates the page when a name a visitor reads changes, and not for a label nobody sees', async () => {
    const country = await testData.createRegion(payload, { level: 'country' })
    const city = await testData.createRegion(payload, { level: 'city', parent: country.id })
    const region = await testData.createRegion(payload, {
      label: 'Karwar',
      level: 'city',
      mapboxId: karwarId(),
      parent: country.id,
    })
    const dateAfter = async (data: Partial<Region>) => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      await payload.update({ collection: 'regions', id: region.id, data })
      const after = await payload.findByID({ collection: 'regions', id: region.id, depth: 0 })
      return after.contentChangedAt!
    }
    const asVenue = await dateAfter({ level: 'venue', parent: city.id })
    const renamed = await dateAfter({ label: named('Karwar Hall') })
    expect(renamed > asVenue).toBe(true)

    const asCity = await dateAfter({ level: 'city', parent: country.id })
    expect(await dateAfter({ label: named('Internal') })).toBe(asCity)
  })

  it('names a region saved while Mapbox was down on its next save', async () => {
    const parent = await testData.createRegion(payload, { level: 'country' })
    vi.mocked(fetch).mockRejectedValue(new Error('Mapbox is down'))
    const label = named('Karwar')
    // Not `createRegion`, which gives every region a point, and a point is what a failed lookup leaves out.
    const region = await payload.create({
      collection: 'regions',
      data: createData<'regions'>({
        label,
        level: 'city',
        mapboxId: karwarId(),
        parent: parent.id,
      }),
    })
    expect(await nameIn(region.id, 'en')).toBe(label)
    expect(await nameIn(region.id, 'kn')).toBeNull()

    vi.mocked(fetch).mockImplementation(
      async (input) =>
        ({
          ok: true,
          status: 200,
          json: async () => mapboxAnswer(String(input)),
        }) as Response,
    )
    await payload.update({ collection: 'regions', id: region.id, data: { subtitle: 'Coast' } })
    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
  })

  it("titles an online class with the region's name, Mapbox's or else its label", async () => {
    const region = await testData.createRegion(payload, {
      label: named('Karwar Town'),
      mapboxId: karwarId(),
    })
    const manual = await testData.createRegion(payload, { label: named('Hand Placed') })
    const req = await createLocalReq({}, payload)
    expect(await autoEventTitle({ region: region.id, req, locale: 'kn' })).toContain('ಕಾರವಾರ')
    // French falls back to Mapbox's English name, never the label.
    expect(await autoEventTitle({ region: region.id, req, locale: 'fr' })).toMatch(/Karwar$/)
    expect(await autoEventTitle({ region: manual.id, req, locale: 'kn' })).toContain(manual.label)
  })
})
