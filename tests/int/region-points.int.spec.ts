import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { circleBbox, withMinimumSide } from '@/lib/geography/bbox'
import type { PlaceOutcome } from '@/lib/mapbox/geocoder'
import type { Region } from '@/payload-types'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

const lookup = vi.hoisted(() => ({
  outcome: { status: 'unavailable' } as PlaceOutcome,
  calls: [] as string[],
}))
const QUEBEC_BOX: NonNullable<Region['bbox']> = [-71.55, 46.73, -71.13, 46.98]
const found = (over: Partial<Extract<PlaceOutcome, { status: 'found' }>> = {}): PlaceOutcome => ({
  status: 'found',
  latitude: 1,
  longitude: 2,
  isoCode: null,
  bbox: null,
  names: {},
  ...over,
})
const reported = vi.hoisted(() => ({ calls: [] as Array<{ level?: string }> }))

vi.mock('@/lib/mapbox/geocoder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mapbox/geocoder')>()),
  lookupMapboxPlace: vi.fn(async (id: string) => {
    lookup.calls.push(id)
    return lookup.outcome
  }),
}))

vi.mock('@/plugins/sentry/capture', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/plugins/sentry/capture')>()
  return {
    ...original,
    capture: vi.fn((args: Parameters<typeof original.capture>[0]) => {
      reported.calls.push(args)
      return original.capture(args)
    }),
  }
})

/**
 * A Mapbox-identified region takes its own point from its id
 * (`fillRegionPoint`). The coordinate fields are hidden for it by
 * `admin.condition`, so this reads the stored row back with raw SQL to prove
 * the hook's write is persisted anyway.
 */
describe('Regions fillRegionPoint', () => {
  let payload: Payload
  let cleanup: (() => Promise<void>) | undefined
  let seq = 0

  const create = (mapboxId: string, extra: Record<string, unknown> = {}): Promise<Region> =>
    testData.createRegion(payload, {
      level: 'country',
      mapboxId,
      latitude: null,
      longitude: null,
      radius: null,
      ...extra,
    } as never)

  const stored = (id: number) =>
    withSchema(payload, async (tx) => {
      const result = await tx.execute(
        sql`SELECT latitude::float8 AS latitude, longitude::float8 AS longitude FROM "regions" WHERE id = ${id}`,
      )
      return result.rows[0] as { latitude: number | null; longitude: number | null }
    })

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
  })

  afterAll(async () => {
    await cleanup?.()
  })

  beforeEach(() => {
    lookup.outcome = found({ latitude: 46.812187, longitude: -71.20278, bbox: QUEBEC_BOX })
    lookup.calls = []
    reported.calls = []
  })

  it('stores the looked-up point for a Mapbox id, though the fields are hidden', async () => {
    const region = await create(`mbx-create-${++seq}`)
    expect(await stored(region.id)).toEqual({ latitude: 46.812187, longitude: -71.20278 })
  })

  it('leaves a manual region its hand-entered coordinates and asks nothing', async () => {
    const region = await create(`manual-points-${++seq}`, {
      latitude: 10,
      longitude: 20,
      radius: 500,
    })
    expect(lookup.calls).toEqual([])
    expect(await stored(region.id)).toEqual({ latitude: 10, longitude: 20 })
  })

  it('saves without a point, and reports it, when the lookup fails', async () => {
    lookup.outcome = { status: 'unavailable' }
    const region = await create(`mbx-fail-${++seq}`)
    expect(await stored(region.id)).toEqual({ latitude: null, longitude: null })
    expect(reported.calls.at(-1)).toMatchObject({ level: 'warning' })
  })

  it('looks up only when the id changed or a coordinate is missing', async () => {
    const id = `mbx-update-${++seq}`
    const region = await create(id)
    lookup.calls = []

    await payload.update({ collection: 'regions', id: region.id, data: { label: 'Renamed' } })
    expect(lookup.calls).toEqual([])

    lookup.outcome = found()
    const next = `${id}-next`
    await payload.update({ collection: 'regions', id: region.id, data: { mapboxId: next } })
    expect(lookup.calls).toEqual([next])
    expect(await stored(region.id)).toEqual({ latitude: 1, longitude: 2 })
  })

  describe('a country or state ISO code', () => {
    const state = async (mapboxId: string, extra: Record<string, unknown> = {}) => {
      lookup.outcome = found()
      const country = await create(`mbx-iso-country-${++seq}`)
      lookup.outcome = found({ isoCode: 'ca-qc' })
      return create(mapboxId, { level: 'region', parent: country.id, ...extra })
    }

    it('comes from the same lookup, each level taking only its own shape of code', async () => {
      lookup.outcome = found({ isoCode: 'CA-QC' })
      const misfiled = await create(`mbx-iso-c-${++seq}`)
      expect(misfiled.isoCode ?? null).toBeNull()

      lookup.outcome = found({ isoCode: 'ca' })
      const country = await create(`mbx-iso-ca-${++seq}`)
      expect(country.isoCode).toBe('CA')

      const region = await state(`mbx-iso-s-${++seq}`)
      expect(region.isoCode).toBe('CA-QC')
    })

    it('keeps a code the editor typed, and takes a new place’s code over an old one', async () => {
      const region = await state(`mbx-iso-typed-${++seq}`, { isoCode: 'CA-ON' })
      expect(region.isoCode).toBe('CA-ON')

      // The admin form sends every field, so the old code rides along unchanged.
      lookup.outcome = found({ isoCode: 'CA-BC' })
      const moved = await payload.update({
        collection: 'regions',
        id: region.id,
        data: { mapboxId: `mbx-iso-moved-${++seq}`, isoCode: 'CA-ON' },
      })
      expect(moved.isoCode).toBe('CA-BC')
    })

    it('drops a code that fails the field’s own check', async () => {
      lookup.outcome = found({ isoCode: 'QUEBEC' })
      const country = await create(`mbx-iso-bad-c-${++seq}`)
      const region = await create(`mbx-iso-bad-${++seq}`, { level: 'region', parent: country.id })
      expect(region.isoCode ?? null).toBeNull()
    })
  })

  describe('a place’s box', () => {
    it('comes from the same lookup, for every level but a venue', async () => {
      const country = await create(`mbx-box-country-${++seq}`)
      expect(country.bbox).toEqual(QUEBEC_BOX)
      const city = await create(`mbx-box-city-${++seq}`, { level: 'city', parent: country.id })
      const venue = await create(`mbx-box-venue-${++seq}`, { level: 'venue', parent: city.id })
      expect(venue.bbox ?? null).toBeNull()
    })

    it('follows a level change', async () => {
      const country = await create(`mbx-box-lc-${++seq}`)
      const city = await create(`mbx-box-lcity-${++seq}`, { level: 'city', parent: country.id })
      const moving = await create(`mbx-box-lmove-${++seq}`, { level: 'city', parent: country.id })
      const update = (level: 'city' | 'venue', parent: number) =>
        payload.update({ collection: 'regions', id: moving.id, data: { level, parent } })
      expect((await update('venue', city.id)).bbox ?? null).toBeNull()
      expect((await update('city', country.id)).bbox).toEqual(QUEBEC_BOX)
    })

    it('is at least 1 km a side, though Mapbox gives a dot', async () => {
      lookup.outcome = found({ bbox: [11.7721, 45.2661, 11.7721, 45.2661] })
      const region = await create(`mbx-box-dot-${++seq}`)
      expect(region.bbox).toEqual(withMinimumSide([11.7721, 45.2661, 11.7721, 45.2661]))
      expect((region.bbox?.[2] ?? 0) - (region.bbox?.[0] ?? 0)).toBeGreaterThan(0.01)
    })

    it('is the box round a manual region’s circle, with no lookup', async () => {
      const region = await create(`manual-box-${++seq}`, {
        latitude: 0,
        longitude: 0,
        radius: 1113.2,
      })
      expect(lookup.calls).toEqual([])
      expect(region.bbox).toEqual(circleBbox(0, 0, 1113.2))
    })

    it('asks Mapbox nothing when only the box is missing', async () => {
      lookup.outcome = found()
      const region = await create(`mbx-box-none-${++seq}`)
      lookup.calls = []
      await payload.update({ collection: 'regions', id: region.id, data: { label: 'Again' } })
      expect(lookup.calls).toEqual([])
    })

    it('is dropped when a new id cannot be looked up', async () => {
      const region = await create(`mbx-box-moved-${++seq}`)
      lookup.outcome = { status: 'unavailable' }
      const moved = await payload.update({
        collection: 'regions',
        id: region.id,
        data: { mapboxId: `mbx-box-moved-${++seq}` },
      })
      expect(moved.bbox ?? null).toBeNull()
    })
  })

  it('fills a missing point on a later save', async () => {
    lookup.outcome = { status: 'unavailable' }
    const region = await create(`mbx-late-${++seq}`)
    lookup.outcome = found({ latitude: 3, longitude: 4 })
    await payload.update({ collection: 'regions', id: region.id, data: { label: 'Again' } })
    expect(await stored(region.id)).toEqual({ latitude: 3, longitude: 4 })
  })
})
