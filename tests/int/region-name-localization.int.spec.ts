import { createLocalReq, type Payload } from 'payload'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LocalizeRegionName,
  localizeRegionName,
} from '@/jobs/LocalizeRegionName/LocalizeRegionName'
import { autoEventTitle } from '@/lib/eventTitle/autoTitle'
import type { Region } from '@/payload-types'

import { runTaskHandler } from '../utils/taskRunner'
import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

const KARWAR = 'dXJuOm1ieHBsYzpBVHVJYXc'

/** A name of its own per region, since the slug is made from it and must be unique. */
const named = (name: string) => `${name} ${Math.random().toString(36).slice(2, 8)}`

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

  const queuedFor = async (regionId: number) => {
    const { docs } = await payload.find({
      collection: 'payload-jobs',
      where: { taskSlug: { equals: 'localizeRegionName' } },
      limit: 200,
      sort: 'createdAt',
      depth: 0,
    })
    return docs.filter((job) => (job.input as { regionId?: number }).regionId === regionId)
  }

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

  const run = (region: Region, sourceLocale = 'en') =>
    runTaskHandler(LocalizeRegionName, { payload, input: { regionId: region.id, sourceLocale } })

  it('names a new region in every locale from Mapbox, keeping its English name', async () => {
    const region = await testData.createRegion(payload, {
      name: 'Karwar Town',
      mapboxId: `${KARWAR}-${Date.now()}`,
    })
    const [job] = await queuedFor(region.id)
    expect(job?.input).toMatchObject({ regionId: region.id, sourceLocale: 'en' })

    expect((await run(region)).outcome).toBe('localized')
    expect(await nameIn(region.id, 'kn')).toBe('ಕಾರವಾರ')
    expect(await nameIn(region.id, 'en')).toBe('Karwar Town')
    expect(await nameIn(region.id, 'en-AU')).toBe('Karwar Town')
    // No French name at Mapbox: the English one, not an empty field the admin would refuse.
    expect(await nameIn(region.id, 'fr')).toBe('Karwar Town')
    // The adapter's own write would have emptied the breadcrumbs, and the path with them.
    const after = await payload.findByID({ collection: 'regions', id: region.id, depth: 0 })
    expect(after.breadcrumbs).toHaveLength(region.breadcrumbs?.length ?? 0)
    expect(after.breadcrumbs?.length).toBeGreaterThan(1)
  })

  it('copies a manual place into every locale, asking Mapbox nothing', async () => {
    const manual = await testData.createRegion(payload, { name: 'Hand Placed' })
    vi.mocked(fetch).mockClear()
    expect((await run(manual)).outcome).toBe('copied')
    expect(fetch).not.toHaveBeenCalled()
    expect(await nameIn(manual.id, 'kn')).toBe('Hand Placed')
  })

  it("leaves a place picked while Mapbox answered to that save's own run", async () => {
    const name = named('Karwar Town')
    const region = await testData.createRegion(payload, {
      name,
      mapboxId: `${KARWAR}-moved-${Date.now()}`,
    })
    const outcome = await localizeRegionName({
      req: await createLocalReq({}, payload),
      regionId: region.id,
      sourceLocale: 'en',
      lookup: async () => {
        await payload.db.updateOne({
          collection: 'regions',
          id: region.id,
          data: { mapboxId: `manual-moved-${Date.now()}` },
        })
        return { status: 'found', names: { kn: 'ಕಾರವಾರ' } }
      },
    })
    expect(outcome).toBe('moved')
    expect(await nameIn(region.id, 'kn')).not.toBe('ಕಾರವಾರ')
  })

  it('queues a run for an English rename, and none for a rename in another locale', async () => {
    const region = await testData.createRegion(payload, { name: 'Before' })
    const before = (await queuedFor(region.id)).length

    await payload.update({
      collection: 'regions',
      id: region.id,
      locale: 'kn',
      data: { name: 'ಮೊದಲು' },
    })
    expect(await queuedFor(region.id)).toHaveLength(before)

    await payload.update({
      collection: 'regions',
      id: region.id,
      locale: 'en',
      data: { name: 'After' },
    })
    expect(await queuedFor(region.id)).toHaveLength(before + 1)
  })

  it("composes an online class's auto-title with the region's name in the reader's locale", async () => {
    const name = named('Karwar Town')
    const region = await testData.createRegion(payload, {
      name,
      mapboxId: `${KARWAR}-title-${Date.now()}`,
    })
    await run(region)
    const req = await createLocalReq({}, payload)
    expect(await autoEventTitle({ region: region.id, req, locale: 'kn' })).toContain('ಕಾರವಾರ')
    expect(await autoEventTitle({ region: region.id, req, locale: 'en' })).toContain(name)
  })
})
