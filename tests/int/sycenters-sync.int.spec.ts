/**
 * The SYCenters sync against a real schema: SYCenters itself and Mapbox are
 * stubs, so each case decides what the two answer, and the rest — regions,
 * events, their lifecycle — is the real write path.
 */

import type { Payload, PayloadRequest } from 'payload'

import { createLocalReq } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import type { GeocodedLocation } from '@/lib/mapbox/geocoder'
import { relationId } from '@/lib/utilities/relationId'
import type { Geocode } from '@/plugins/eventImport/locate'
import type { CacheCentre, Centre, SyCentersApi } from '@/plugins/eventImport/sycenters/api'
import { syncSyCenters } from '@/plugins/eventImport/sycenters/sync'

import { setLifecycleState } from '../utils/lifecycleFixtures'
import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

const NOW = new Date('2026-12-21T00:00:00Z')

/** Mapbox's towns: where each lies, its place id, and the state it is in. */
const TOWNS: Record<
  string,
  { at: [number, number]; placeId: string; state: string; stateId: string; iso: string }
> = {
  Pune: { at: [18.5, 73.8], placeId: 'place.pune', ...inMaharashtra() },
  Nashik: { at: [20.0, 73.78], placeId: 'place.nashik', ...inMaharashtra() },
  Kochi: {
    at: [9.93, 76.27],
    placeId: 'place.kochi',
    state: 'Kerala',
    stateId: 'region.kl',
    iso: 'IN-KL',
  },
}

function inMaharashtra() {
  return { state: 'Maharashtra', stateId: 'region.mh', iso: 'IN-MH' }
}

/** A town by name, or the one within ~20 km of a point. */
const geocode: Geocode = async (args) => {
  const name =
    args.kind === 'point'
      ? Object.keys(TOWNS).find((key) => {
          const [lat, lng] = TOWNS[key]!.at
          return Math.abs(lat - args.latitude) < 0.2 && Math.abs(lng - args.longitude) < 0.2
        })
      : args.kind === 'postcode'
        ? undefined
        : args.city
  const town = name ? TOWNS[name] : undefined
  if (!name || !town) return { status: 'missed' }
  const location: GeocodedLocation = {
    mapboxId: town.placeId,
    featureType: 'place',
    latitude: town.at[0],
    longitude: town.at[1],
    placeName: name,
    placeId: town.placeId,
    postcode: null,
    stateId: town.stateId,
    state: { name: town.state, isoCode: town.iso },
    countryId: 'country.in',
    matchCode: null,
    fullAddress: null,
  }
  return { status: 'found', location }
}

function centre(id: number, overrides: Partial<Centre> = {}): Centre {
  return {
    id,
    name: `Pune:Centre ${id}`,
    country: 'India',
    state: 'Maharashtra',
    district: 'Pune',
    city: 'Pune',
    address: `${id} NDA Road, Pune`,
    time_day: 'SATURDAY',
    time_hour: 1830,
    lat: 18.49,
    lng: 73.78,
    updated_at: '2026-12-01T10:00:00.000000Z',
    contact_1_name: 'Coordinator',
    contact_1_phone: '9000000000',
    translation: null,
    ...overrides,
  }
}

/** A SYCenters holding these centres, counting the detail reads each run makes. */
function stubApi(centres: Centre[]): SyCentersApi & { reads: number[] } {
  const reads: number[] = []
  return {
    reads,
    cache: async () => centres.map((full): CacheCentre => ({ ...full })),
    centre: async (id) => {
      reads.push(id)
      return centres.find((full) => full.id === id) ?? null
    },
  }
}

describe('SYCenters sync', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let req: PayloadRequest
  let india: number

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    req = await createLocalReq({}, payload)
    india = (
      await testData.createRegion(payload, {
        name: 'India',
        level: 'country',
        isoCode: 'IN',
        parent: null,
      })
    ).id
    const stateManager = await testData.createManager(payload, { name: 'Kerala Manager' })
    await testData.createRegion(payload, {
      name: 'Kerala',
      level: 'region',
      isoCode: 'IN-KL',
      mapboxId: 'region.kl',
      parent: india,
      managers: [stateManager.id],
    })
  })

  afterAll(async () => {
    await cleanup()
  })

  const sync = (api: SyCentersApi, dryRun = false) =>
    syncSyCenters({ req, api, dryRun, geocode, now: NOW })

  const synced = async () =>
    (
      await payload.find({
        collection: 'events',
        where: { syncSource: { equals: 'sycenters' } },
        trash: true,
        depth: 0,
        pagination: false,
        overrideAccess: true,
      })
    ).docs

  const syncedById = async (syncId: number) =>
    (await synced()).find((event) => event.syncId === String(syncId))!

  const NASHIK = { city: 'Nashik', district: 'Nashik', lat: 20.01, lng: 73.79 }
  /** Centre 7 as SYCenters has it from the hand-deleted case on. */
  const NASHIK_TUESDAY = {
    ...NASHIK,
    time_day: 'TUESDAY',
    updated_at: '2026-12-16T10:00:00.000000Z',
  }
  const KERALA = centre(2, { state: 'Kerala', city: 'Kochi', district: 'Ernakulam' })
  const STALE = centre(3, { updated_at: '2025-06-01T00:00:00.000000Z' })
  const MIRRORED = centre(4, { sync_platform: 'sahaj-atlas' })
  const UNPINNED = centre(5, { lat: 0, lng: 0 })
  const ABROAD = centre(6, { country: 'Nepal' })
  const UNDATED = centre(12, { updated_at: null })

  it('a dry run reports what it would do and writes nothing', async () => {
    const regionsBefore = (await payload.count({ collection: 'regions' })).totalDocs
    const report = await sync(
      stubApi([centre(1), KERALA, STALE, MIRRORED, UNPINNED, ABROAD, UNDATED]),
      true,
    )

    // A centre nothing dates is named, not folded into the gap between `india` and `eligible`.
    expect(report.failed).toMatchObject([{ id: 12, reason: 'SYCenters gave no last-change date' }])
    expect(report).toMatchObject({ india: 6, eligible: 3, managedState: { Kerala: 1 } })
    expect(report.created.map(({ id }) => id)).toEqual([1])
    expect(report.noLocation.map(({ id }) => id)).toEqual([5])
    expect(report.createdRegions).toEqual([
      { name: 'Maharashtra', level: 'region', parent: 'India' },
      { name: 'Pune', level: 'city', parent: 'Maharashtra' },
    ])
    expect(await synced()).toEqual([])
    expect((await payload.count({ collection: 'regions' })).totalDocs).toBe(regionsBefore)
  })

  it('imports a centre as a published, unverified class with no manager, filed under a new state', async () => {
    const report = await sync(stubApi([centre(1), KERALA, STALE, MIRRORED, UNPINNED]))
    expect(report.failed).toEqual([])
    expect(report.created.map(({ id }) => id)).toEqual([1])

    const [event, ...others] = await synced()
    expect(others).toEqual([])
    expect(event).toMatchObject({
      syncSource: 'sycenters',
      syncId: '1',
      verificationStage: 'unverified',
      manager: null,
      _status: 'published',
      languages: ['en', 'mr'],
    })
    const city = await payload.findByID({
      collection: 'regions',
      id: relationId(event!.region)!,
      depth: 0,
    })
    expect(city).toMatchObject({ name: 'Pune', level: 'city', mapboxId: 'place.pune' })
    const state = await payload.findByID({
      collection: 'regions',
      id: relationId(city.parent)!,
      depth: 0,
    })
    expect(state).toMatchObject({ name: 'Maharashtra', level: 'region', isoCode: 'IN-MH' })
    expect(relationId(state.parent)).toBe(india)
  })

  it('skips a centre SYCenters has not changed, without reading it', async () => {
    const api = stubApi([centre(1)])
    const report = await sync(api)
    expect(report.unchanged).toBe(1)
    expect(api.reads).toEqual([])
  })

  it('updates a class whose centre changed, and files a second town under the same state', async () => {
    const report = await sync(
      stubApi([
        centre(1, { time_day: 'SUNDAY', updated_at: '2026-12-10T10:00:00.000000Z' }),
        centre(7, NASHIK),
      ]),
    )
    expect(report.updated.map(({ id }) => id)).toEqual([1])
    expect(report.created.map(({ id }) => id)).toEqual([7])
    expect(report.createdRegions).toEqual([
      { name: 'Nashik', level: 'city', parent: 'Maharashtra' },
    ])
    expect((await syncedById(1)).schedule?.weekdays).toEqual(['SU'])
  })

  const SUNDAY = centre(1, { time_day: 'SUNDAY', updated_at: '2026-12-10T10:00:00.000000Z' })

  it('trashes an unadopted class whose centre left SYCenters, and restores it when it returns unchanged', async () => {
    const report = await sync(stubApi([SUNDAY]))
    expect(report.trashed).toMatchObject([{ id: 7, reason: 'gone from SYCenters' }])
    expect((await syncedById(7)).deletedAt).toBeTruthy()

    const back = await sync(stubApi([SUNDAY, centre(7, NASHIK)]))
    expect(back.restored.map(({ id }) => id)).toEqual([7])
    expect((await syncedById(7)).deletedAt).toBeFalsy()
  })

  it('keeps a class a person deleted in the trash, in step with its centre, until a person restores it', async () => {
    const { id } = await syncedById(7)
    await payload.update({
      collection: 'events',
      id,
      data: { deletedAt: '2026-12-20T09:00:00.000Z' },
      overrideAccess: true,
    })

    const report = await sync(stubApi([SUNDAY, centre(7, NASHIK_TUESDAY)]))
    expect(report).toMatchObject({ deletedByHand: 1, updated: [], restored: [], trashed: [] })
    const kept = await syncedById(7)
    expect(kept.deletedAt).toBeTruthy()
    expect(kept.schedule?.weekdays).toEqual(['TU'])

    await payload.update({
      collection: 'events',
      id,
      data: { deletedAt: null },
      trash: true,
      overrideAccess: true,
    })
    expect(await sync(stubApi([SUNDAY, centre(7, NASHIK_TUESDAY)]))).toMatchObject({
      unchanged: 2,
      deletedByHand: 0,
    })
  })

  it('leaves an adopted class alone, even when its centre changes or vanishes', async () => {
    const adopter = await testData.createManager(payload, { name: 'Adopter' })
    const event = await syncedById(1)
    await setLifecycleState({
      payload,
      collection: 'events',
      id: event.id,
      data: { manager: adopter.id, verificationStage: 'verified' },
    })

    const changed = await sync(
      stubApi([
        centre(1, { time_day: 'MONDAY', updated_at: '2026-12-20T10:00:00.000000Z' }),
        centre(7, NASHIK_TUESDAY),
      ]),
    )
    expect(changed).toMatchObject({ adopted: 1, updated: [], trashed: [] })

    const gone = await sync(stubApi([centre(7, NASHIK_TUESDAY)]))
    expect(gone.trashed).toEqual([])
    const after = await syncedById(1)
    expect(after.deletedAt).toBeFalsy()
    expect(after.schedule?.weekdays).toEqual(['SU'])
  })

  it('files a centre Mapbox cannot place by its town under its district, else under the town at its pin', async () => {
    const report = await sync(
      stubApi([
        centre(7, NASHIK_TUESDAY),
        centre(9, { city: 'Baner', district: 'Pune' }),
        centre(10, { city: 'Nowhere', district: 'Nowhere', lat: 25, lng: 80 }),
        centre(11, { city: 'Hinjewadi', district: 'Mulshi' }),
      ]),
    )
    expect(report.created.map(({ id }) => id)).toEqual([9, 11])
    expect(report.failed.map(({ id }) => id)).toEqual([10])
    expect(report.createdRegions).toEqual([])
    expect(relationId((await syncedById(9)).region)).toBe(relationId((await syncedById(1)).region))
  })

  it('stops creating in a state once it has a manager, but keeps its synced classes in step', async () => {
    const stateManager = await testData.createManager(payload, { name: 'Maharashtra Manager' })
    const [maharashtra] = (
      await payload.find({
        collection: 'regions',
        where: { isoCode: { equals: 'IN-MH' } },
        depth: 0,
      })
    ).docs
    await payload.update({
      collection: 'regions',
      id: maharashtra!.id,
      data: { managers: [stateManager.id] },
      overrideAccess: true,
    })

    const report = await sync(
      stubApi([
        centre(7, {
          ...NASHIK,
          time_day: 'FRIDAY',
          updated_at: '2026-12-18T10:00:00.000000Z',
        }),
        centre(8),
      ]),
    )
    expect(report).toMatchObject({ managedState: { Maharashtra: 1 }, created: [] })
    expect(report.updated.map(({ id }) => id)).toEqual([7])
    expect((await syncedById(7)).schedule?.weekdays).toEqual(['FR'])
  })

  it('keeps a class whose centre /cache lists in an entry it cannot read', async () => {
    const report = await sync({
      ...stubApi([centre(8)]),
      cache: async () => [{ id: 7 }, centre(8)],
    })
    expect(report.trashed).toEqual([])
    expect((await syncedById(7)).deletedAt).toBeFalsy()
  })

  it('fails a run whose /cache lists no centre in India, and trashes nothing', async () => {
    await expect(sync(stubApi([]))).rejects.toThrow('no centre in India')
    expect((await syncedById(7)).deletedAt).toBeFalsy()
  })

  it('leaves a class a manager adopts while the run is reading SYCenters', async () => {
    const adopter = await testData.createManager(payload, { name: 'Late Adopter' })
    const { id } = await syncedById(7)
    const api = stubApi([
      centre(7, { ...NASHIK, time_day: 'WEDNESDAY', updated_at: '2026-12-19T10:00:00.000000Z' }),
    ])
    const report = await sync({
      ...api,
      centre: async (centreId) => {
        await setLifecycleState({
          payload,
          collection: 'events',
          id,
          data: { manager: adopter.id, verificationStage: 'verified' },
        })
        return api.centre(centreId)
      },
    })
    expect(report.failed).toMatchObject([
      { id: 7, reason: expect.stringContaining('changed in the CMS') },
    ])
    expect((await syncedById(7)).schedule?.weekdays).toEqual(['FR'])
  })
})
