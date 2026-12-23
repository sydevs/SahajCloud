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

describe('region name localization', () => {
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

  const nameIn = async (id: number, locale: 'en' | 'en-AU' | 'fr' | 'kn') =>
    (
      (await payload.findByID({
        collection: 'regions',
        id,
        locale,
        fallbackLocale: false,
        depth: 0,
      })) as Region
    ).name

  it("names a new region in every locale from the save's one lookup, keeping its English name", async () => {
    const parent = await testData.createRegion(payload, { level: 'country' })
    vi.mocked(fetch).mockClear()
    const region = await testData.createRegion(payload, {
      name: 'Karwar Town',
      mapboxId: karwarId(),
      parent: parent.id,
    })
    // The point and the names come from one request.
    expect(fetch).toHaveBeenCalledTimes(1)

    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
    expect(await nameIn(region.id, 'en')).toBe('Karwar Town')
    expect(await nameIn(region.id, 'en-AU')).toBe('Karwar Town')
    // No French name at Mapbox: the English one, not an empty field the admin would refuse.
    expect(await nameIn(region.id, 'fr')).toBe('Karwar Town')
    // The adapter's own write would have emptied the breadcrumbs, and the path with them.
    const after = await payload.findByID({ collection: 'regions', id: region.id, depth: 0 })
    expect(after.breadcrumbs).toHaveLength(2)
  })

  it('copies a manual place into every locale, asking Mapbox nothing, and names a new place', async () => {
    vi.mocked(fetch).mockClear()
    const region = await testData.createRegion(payload, { name: 'Hand Placed' })
    expect(fetch).not.toHaveBeenCalled()
    expect(await nameIn(region.id, 'kn')).toBe('Hand Placed')

    await payload.update({ collection: 'regions', id: region.id, data: { mapboxId: karwarId() } })
    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
    expect(await nameIn(region.id, 'en')).toBe('Hand Placed')
  })

  it('carries an English rename to the locales that held the old name, and no other', async () => {
    const before = named('Karwar Town')
    const region = await testData.createRegion(payload, { name: before, mapboxId: karwarId() })

    const refreshes = async () =>
      (
        await payload.count({
          collection: 'payload-jobs',
          where: { taskSlug: { equals: 'refreshEventLabels' } },
        })
      ).totalDocs
    const queuedAtStart = await refreshes()

    const after = named('Karwar City')
    await payload.update({ collection: 'regions', id: region.id, data: { name: after } })
    expect(await refreshes()).toBe(queuedAtStart + 1)
    expect(await nameIn(region.id, 'fr')).toBe(after)
    expect(await nameIn(region.id, 'en-AU')).toBe(after)
    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')

    // A rename in another locale is that locale's own, though English held the same name.
    await payload.update({
      collection: 'regions',
      id: region.id,
      locale: 'fr',
      data: { name: 'Karwar Ville' },
    })
    expect(await nameIn(region.id, 'fr')).toBe('Karwar Ville')
    expect(await nameIn(region.id, 'en')).toBe(after)
    expect(await nameIn(region.id, 'en-AU')).toBe(after)
    // A class's admin label is English, so it still names the region rightly.
    expect(await refreshes()).toBe(queuedAtStart + 1)
  })

  it("composes an online class's auto-title with the region's name in the reader's locale", async () => {
    const name = named('Karwar Town')
    const region = await testData.createRegion(payload, { name, mapboxId: karwarId() })
    const req = await createLocalReq({}, payload)
    expect(await autoEventTitle({ region: region.id, req, locale: 'kn' })).toContain('ಕಾರವಾರ')
    expect(await autoEventTitle({ region: region.id, req, locale: 'en' })).toContain(name)
  })
})
