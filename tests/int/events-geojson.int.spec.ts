import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { eventsGeoJson } from '@/collections/Events/endpoints/geojson'
import type { EventFeature } from '@/collections/Events/endpoints/responseTypes'
import { serverEnv } from '@/lib/env'
import { mintLivePreviewToken } from '@/lib/livePreview/token'
import { PREVIEW_SECRET_HEADER } from '@/lib/utilities/previewSecret'
import type { Event } from '@/payload-types'

import { storeInvalidEvent } from '../utils/storeInvalidEvent'
import { createData, testData, type FixtureOverrides } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

type TestUser = {
  id: number | string
  collection: string
  enabled?: boolean
  roles?: string[]
} | null

type GeoJsonBody = {
  type?: string
  features?: EventFeature[]
  totalDocs?: number
  errors?: unknown
}

const SCHEDULE = {
  firstDate: '2025-01-06T10:00:00.000Z',
  firstDate_tz: 'Europe/London',
  recurrenceType: 'DAILY',
  interval: 1,
} as const

describe('eventsGeoJson endpoint', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let client: TestUser
  let regionId: number
  let managerId: number
  let offlineEventId: number
  let onlineEventId: number
  let draftEventId: number

  async function callGeoJson(
    query: Record<string, unknown>,
    user: TestUser = client,
    headers: Headers = new Headers(),
  ): Promise<{ status: number; headers: Headers; body: GeoJsonBody }> {
    const req = {
      payload,
      query,
      headers,
      routeParams: {},
      context: {},
      user,
    } as unknown as PayloadRequest
    const response = (await eventsGeoJson.handler(req)) as Response
    return { status: response.status, headers: response.headers, body: await response.json() }
  }

  // Always-valid select (depth 1 so no populate is required).
  const SELECT = {
    select: { title: true, eventType: true, address: { latitude: true, longitude: true } },
    depth: 1,
  }

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup

    const manager = await testData.createManager(payload, {
      name: 'Geo Manager',
      email: 'geo-manager@example.com',
    })
    managerId = manager.id
    const clientDoc = await testData.createClient(payload, managerId, {
      label: 'Atlas GeoJSON Client',
      roles: ['sahaj-atlas-client'],
    })
    client = {
      id: clientDoc.id,
      collection: 'clients',
      enabled: true,
      roles: ['sahaj-atlas-client'],
    }

    // Only a country may be parentless (`requireParent`), so the city names one.
    const geoCountry = await payload.create({
      collection: 'regions',
      overrideAccess: true,
      data: createData<'regions'>({
        label: 'Geoland',
        level: 'country',
        mapboxId: 'geo-geoland',
        slug: 'zz',
      }),
    })
    const region = await payload.create({
      collection: 'regions',
      overrideAccess: true,
      data: createData<'regions'>({
        label: 'Geo City',
        level: 'city',
        mapboxId: 'geo-city',
        slug: 'geo-city',
        parent: geoCountry.id,
      }),
    })
    regionId = region.id

    // Annotated rather than `as const`: the latter froze `languages` to a
    // readonly tuple, which no `string[]` field accepts.
    const common: FixtureOverrides<Event> = {
      languages: ['en'],
      registrationMode: 'sahaj-atlas',
      manager: managerId,
      region: regionId,
      schedule: SCHEDULE,
    }

    const offline = await payload.create({
      collection: 'events',
      overrideAccess: true,
      data: createData<'events'>({
        ...common,
        title: 'Offline Meetup',
        eventType: 'offline',
        address: {
          street: '1 Test St',
          city: 'London',
          country: 'GB',
          latitude: 51.5,
          longitude: -0.12,
        },
        _status: 'published',
      }),
    })
    offlineEventId = offline.id

    const online = await payload.create({
      collection: 'events',
      overrideAccess: true,
      data: createData<'events'>({
        ...common,
        title: 'Online Session',
        eventType: 'online',
        onlineUrl: 'https://example.com/meet',
        _status: 'published',
      }),
    })
    onlineEventId = online.id

    const draft = await payload.create({
      collection: 'events',
      overrideAccess: true,
      data: createData<'events'>({
        ...common,
        title: 'Draft Meetup',
        eventType: 'offline',
        address: { street: '2 Test St', city: 'London', country: 'GB', latitude: 52, longitude: 0 },
        _status: 'draft',
      }),
    })
    draftEventId = draft.id
  })

  it('answers `locale=all` in the default language rather than as a map', async () => {
    const req = {
      payload,
      query: { select: { address: { city: true } }, depth: 1 },
      headers: new Headers(),
      routeParams: {},
      context: {},
      locale: 'all',
      user: client,
    } as unknown as PayloadRequest
    const body = (await ((await eventsGeoJson.handler(req)) as Response).json()) as GeoJsonBody

    const offline = body.features?.find((feature) => feature.id === offlineEventId)
    expect(offline?.properties).toMatchObject({ address: { city: 'London' } })
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('auth gate', () => {
    it('rejects unauthenticated callers with 403', async () => {
      const { status } = await callGeoJson(SELECT, null)
      expect(status).toBe(403)
    })

    it('rejects managers with 403', async () => {
      const { status } = await callGeoJson(SELECT, { id: managerId, collection: 'managers' })
      expect(status).toBe(403)
    })

    it('rejects unpublished (draft) clients with 403', async () => {
      const { status } = await callGeoJson(SELECT, {
        id: client!.id,
        collection: 'clients',
        enabled: false,
        roles: ['sahaj-atlas-client'],
      })
      expect(status).toBe(403)
    })
  })

  describe('query-param enforcement (reuses validateClientQueryParamsHook)', () => {
    it('returns 400 when select is missing', async () => {
      const { status, body } = await callGeoJson({ depth: 1 })
      expect(status).toBe(400)
      expect(body).toHaveProperty('errors')
    })

    it('returns 400 when depth > 1 without populate', async () => {
      const { status } = await callGeoJson({ select: { title: true }, depth: 2 })
      expect(status).toBe(400)
    })

    /**
     * #889. qs hands this handler every param as a string, so it coerces the
     * numeric ones itself — and dropping an uncoercible value answered 200 at
     * payload's default of 10, where `GET /api/events` refuses it. A client
     * typo read ten classes and was told nothing.
     */
    it.each(['abc', ''])('returns 400 for a non-numeric limit (%j)', async (limit) => {
      const { status } = await callGeoJson({ ...SELECT, limit })
      expect(status).toBe(400)
    })

    it('returns 400 for a non-numeric page', async () => {
      const { status } = await callGeoJson({ ...SELECT, page: 'abc' })
      expect(status).toBe(400)
    })

    // A pin, not a regression test: this one passed before the fix too, and it
    // is what stops the fix from refusing every caller qs hands a string.
    it('still coerces a numeric limit arriving as a string', async () => {
      const { status, body } = await callGeoJson({ ...SELECT, limit: '1' })
      expect(status).toBe(200)
      expect(body.features).toHaveLength(1)
    })

    /**
     * sydevs/SahajCloud#670. This handler forwards `where` verbatim and catches its own errors, so
     * Payload's root `afterError` hook — which only `routeError` invokes — never sees a cast
     * failure raised here: without the explicit `mapPostgresCastError` in the catch, this is a
     * flat 500 naming nothing. Driven against real Postgres — the SQLSTATE is the whole assertion.
     */
    it('returns 400 naming the value when a where filter fails an enum cast', async () => {
      // `eventType` is a `select` field (`Events.ts`), hence a Postgres enum column, and the
      // OpenAPI docs advertise filtering on it — a documented client route, not a contrived one.
      // A mocked `find` could only re-assert the fixture.
      const { status, body } = await callGeoJson({
        ...SELECT,
        where: { eventType: { equals: 'bogus' } },
      })
      expect(status).toBe(400)
      expect(body.errors).toEqual([{ code: '22P02', message: expect.stringContaining('"bogus"') }])
    })
  })

  describe('feature collection', () => {
    it('returns a FeatureCollection with pagination metadata', async () => {
      const { status, body } = await callGeoJson(SELECT)
      expect(status).toBe(200)
      expect(body.type).toBe('FeatureCollection')
      expect(Array.isArray(body.features)).toBe(true)
      expect(typeof body.totalDocs).toBe('number')
    })

    it('builds a Point [lon, lat] from an offline event address', async () => {
      const { body } = await callGeoJson(SELECT)
      const feature = body.features!.find((f) => f.id === offlineEventId)
      expect(feature?.geometry).toEqual({ type: 'Point', coordinates: [-0.12, 51.5] })
    })

    it('returns geometry: null for an event without coordinates', async () => {
      const { body } = await callGeoJson(SELECT)
      const feature = body.features!.find((f) => f.id === onlineEventId)
      expect(feature).toBeDefined()
      expect(feature?.geometry).toBeNull()
    })

    it('exposes the selected fields verbatim in properties', async () => {
      const { body } = await callGeoJson(SELECT)
      const feature = body.features!.find((f) => f.id === offlineEventId)
      expect(feature?.properties.title).toBe('Offline Meetup')
      expect(feature?.properties.eventType).toBe('offline')
    })

    it('excludes draft events (published-only access filter)', async () => {
      const { body } = await callGeoJson(SELECT)
      const ids = body.features!.map((f) => f.id)
      expect(ids).toContain(offlineEventId)
      expect(ids).not.toContain(draftEventId)
    })

    it('sets a cacheable Cache-Control header', async () => {
      const { headers } = await callGeoJson(SELECT)
      expect(headers.get('Cache-Control')).toBe('public, max-age=300, s-maxage=300')
    })
  })

  // A live-preview token lifts the published-only access clause, so the feed
  // has to exclude drafts itself. A region-less draft reaching it failed the
  // widget's whole parse (SAHAJATLAS-WEB-2).
  describe('drafts and region-less events', () => {
    let regionlessDraftId: number
    let orphanedEventId: number

    beforeAll(async () => {
      const draft = await payload.create({
        collection: 'events',
        overrideAccess: true,
        draft: true,
        data: createData<'events'>({
          title: 'Unplaced Draft',
          eventType: 'offline',
          languages: ['en'],
          registrationMode: 'sahaj-atlas',
          manager: managerId,
          region: regionId,
          schedule: SCHEDULE,
          _status: 'draft',
        }),
      })
      // `requireRegion` refuses a regionless create, so store the state an
      // older draft can still be in.
      await storeInvalidEvent(payload, draft.id, { region: null })
      regionlessDraftId = draft.id

      // Deleting a region nulls the column on its published events.
      const orphaned = await payload.create({
        collection: 'events',
        overrideAccess: true,
        data: createData<'events'>({
          title: 'Orphaned Meetup',
          eventType: 'offline',
          languages: ['en'],
          registrationMode: 'sahaj-atlas',
          manager: managerId,
          region: regionId,
          schedule: SCHEDULE,
          _status: 'published',
        }),
      })
      await storeInvalidEvent(payload, orphaned.id, { region: null })
      orphanedEventId = orphaned.id
    })

    async function previewHeaders(): Promise<Headers> {
      const token = await mintLivePreviewToken(serverEnv.LIVE_PREVIEW_SIGNING_KEY)
      return new Headers({ [PREVIEW_SECRET_HEADER]: token! })
    }

    async function feedIds(headers: Headers): Promise<number[]> {
      // The widget's live-preview decorator puts `draft=true` on every request.
      // The handler forwards no `draft`, so it is the request's shape, not a lever.
      const { status, body } = await callGeoJson({ ...SELECT, draft: 'true' }, client, headers)
      expect(status).toBe(200)
      return body.features!.map((f) => f.id)
    }

    // Without this, a token that unlocked nothing would pass the next case vacuously.
    it('holds a preview token that unlocks drafts on an ordinary events read', async () => {
      const req = {
        payload,
        headers: await previewHeaders(),
        routeParams: {},
        context: {},
        user: client,
      } as unknown as PayloadRequest
      const { docs } = await payload.find({
        collection: 'events',
        where: { id: { equals: draftEventId } },
        select: { title: true },
        depth: 0,
        overrideAccess: false,
        req,
      })
      expect(docs.map((doc) => doc.id)).toEqual([draftEventId])
    })

    it('serves no draft to a live-preview request', async () => {
      const ids = await feedIds(await previewHeaders())
      expect(ids).toContain(offlineEventId)
      expect(ids).not.toContain(draftEventId)
      expect(ids).not.toContain(regionlessDraftId)
    })

    it('serves no published event whose region is gone', async () => {
      expect(await feedIds(new Headers())).not.toContain(orphanedEventId)
    })
  })

  describe('canonical webPath / webUrl', () => {
    // The feed exposes the server-computed path so the Atlas widget navigates to
    // the final URL directly — no client-side breadcrumb walking, no redirect.
    it('exposes webPath + webUrl even when region is not selected', async () => {
      const { status, body } = await callGeoJson({
        select: { webPath: true, webUrl: true },
        depth: 1,
      })
      expect(status).toBe(200)
      const feature = body.features!.find((f) => f.id === offlineEventId)
      // Region "Geo City" (slug geo-city) sits under country `zz` → event path
      // is `/zz/geo-city/<id>`. `region` was injected so the path resolves.
      expect(feature?.properties.webPath).toBe(`/zz/geo-city/${offlineEventId}`)
      // No client owns this region, so `webUrl` is rooted at the We Meditate
      // surface rather than the (noindex) Atlas host — see #634.
      const base = `${serverEnv.WEMEDITATE_WEB_URL}${serverEnv.WEMEDITATE_ATLAS_BASE_PATH}`
      expect(feature?.properties.webUrl).toBe(`${base}/zz/geo-city/${offlineEventId}`)
    })

    // Most country slugs are their ISO alpha-2 code (#556), so a feature under a
    // country-rooted chain usually carries two letters as its path's first segment.
    it('reflects the ISO country slug in a country-rooted feature path', async () => {
      const country = await payload.create({
        collection: 'regions',
        overrideAccess: true,
        data: { label: 'United Kingdom', level: 'country', mapboxId: 'geo-country', slug: 'gb' },
      })
      const city = await payload.create({
        collection: 'regions',
        overrideAccess: true,
        data: {
          label: 'Geo Town',
          level: 'city',
          mapboxId: 'geo-town',
          slug: 'geo-town',
          parent: country.id,
        },
      })
      const event = await payload.create({
        collection: 'events',
        overrideAccess: true,
        data: createData<'events'>({
          title: 'Country-rooted Meetup',
          eventType: 'offline',
          languages: ['en'],
          registrationMode: 'sahaj-atlas',
          manager: managerId,
          region: city.id,
          schedule: SCHEDULE,
          address: {
            street: '3 Test St',
            city: 'London',
            country: 'GB',
            latitude: 51.5,
            longitude: -0.1,
          },
          _status: 'published',
        }),
      })

      const { body } = await callGeoJson({ select: { webPath: true }, depth: 1 })
      const feature = body.features!.find((f) => f.id === event.id)
      expect(feature?.properties.webPath).toBe(`/gb/geo-town/${event.id}`)
    })
  })

  // ────────────────────────────────────────────────────────────────────────────
  // Finished events (#603): published (so their pages resolve) but off the feed.
  // ────────────────────────────────────────────────────────────────────────────
  describe('finished events', () => {
    /** A published event with the given schedule; `lastDate` is computed on write. */
    const createEvent = async (
      title: string,
      schedule: Record<string, unknown>,
      extra: Record<string, unknown> = {},
    ) => {
      return payload.create({
        collection: 'events',
        overrideAccess: true,
        data: createData<'events'>({
          title,
          eventType: 'online',
          onlineUrl: 'https://example.com/meet',
          languages: ['en'],
          registrationMode: 'sahaj-atlas',
          manager: managerId,
          region: regionId,
          schedule,
          _status: 'published',
          ...extra,
        }),
      })
    }

    const featureIds = async (query: Record<string, unknown> = SELECT) => {
      const { body } = await callGeoJson(query)
      return body.features!.map((f) => f.id)
    }

    it('stores lastDate for a terminating schedule and null for an open-ended one', async () => {
      // 10:30, not SCHEDULE's 10:00: a daily class at 10:00 in this region is
      // already the beforeAll's online event, and a twin would be refused.
      const course = await createEvent('Finite Course', {
        firstDate: '2025-01-06T10:30:00.000Z',
        firstDate_tz: 'Europe/London',
        recurrenceType: 'DAILY',
        interval: 1,
        endingType: 'count',
        count: 3,
      })
      const openEnded = await payload.findByID({
        collection: 'events',
        id: onlineEventId,
        overrideAccess: true,
      })

      // Jan 6, 7, 8 → end of Jan 8 local day (London is UTC+0 in January)
      expect(course.schedule?.lastDate).toBe('2025-01-08T23:59:59.999Z')
      expect(openEnded.schedule?.lastDate).toBeNull()
    })

    it('omits an event whose schedule has run out', async () => {
      const finished = await createEvent('Finished One-off', {
        firstDate: '2020-05-01T10:00:00.000Z',
        firstDate_tz: 'Europe/London',
      })

      expect(await featureIds()).not.toContain(finished.id)
      // …but it is still published, so its page keeps resolving
      const doc = await payload.findByID({
        collection: 'events',
        id: finished.id,
        overrideAccess: true,
      })
      expect(doc._status).toBe('published')
    })

    it('keeps an open-ended recurrence in the feed however old its firstDate', async () => {
      // The MAX_MONTHS_AHEAD false positive: yearly cadence, still running
      const yearly = await createEvent('Yearly Gathering', {
        firstDate: '2020-05-01T10:00:00.000Z',
        firstDate_tz: 'Europe/London',
        recurrenceType: 'MONTHLY',
        interval: 12,
        monthlyMode: 'date',
        monthDay: 1,
      })

      expect(await featureIds()).toContain(yearly.id)
    })

    it('keeps an event whose final occurrence is today until midnight in its own timezone', async () => {
      // A one-off whose only occurrence is *now* — already happened, yet the event stays listed
      // because its local day has not ended. Anchored to the current instant rather than a fixed
      // clock: end-of-local-day is at or after `now` in every timezone, so this cannot straddle a
      // midnight. The timezone contrast itself is pinned in tests/unit/schedule-status.spec.ts.
      const firstDate = new Date().toISOString()
      const endsToday = await createEvent('Ends Today', {
        firstDate,
        firstDate_tz: 'Europe/Berlin',
      })

      expect(endsToday.schedule?.lastDate).not.toBeNull()
      expect(new Date(endsToday.schedule!.lastDate!).getTime()).toBeGreaterThanOrEqual(
        new Date(firstDate).getTime(),
      )
      expect(await featureIds()).toContain(endsToday.id)
    })

    it('never treats an inactive event as finished, however stale its firstDate', async () => {
      const dormant = await createEvent(
        'Dormant Group',
        { firstDate: '2019-01-01T10:00:00.000Z', firstDate_tz: 'Europe/London' },
        {
          inactive: true,
          allowContact: true,
          contactPhone: '+44 20 7000 0000',
          contactName: 'Dormant Contact',
        },
      )

      expect(await featureIds()).toContain(dormant.id)
    })

    it('drops an event whose trailing occurrence is excluded', async () => {
      // Two occurrences 60 days apart, straddling now. Excluding the future one pulls lastDate
      // into the past, so the event leaves the feed — while the same un-excluded rule stays. The
      // two start half an hour apart only because the same rule at the same minute would be
      // refused as a duplicate class, and are anchored at midday so no local date can drift.
      const day = (offsetDays: number) =>
        new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)
      const schedule = {
        firstDate: `${day(-30)}T12:00:00.000Z`,
        firstDate_tz: 'Europe/London',
        recurrenceType: 'DAILY' as const,
        interval: 60,
        endingType: 'count' as const,
        count: 2,
      }

      const running = await createEvent('Tail Intact', schedule)
      const trimmed = await createEvent('Tail Excluded', {
        ...schedule,
        firstDate: `${day(-30)}T12:30:00.000Z`,
        // A generous range around the future occurrence — no exact-date guessing
        exclusions: [{ startDate: day(20), endDate: day(40) }],
      })

      const ids = await featureIds()
      expect(new Date(running.schedule!.lastDate!).getTime()).toBeGreaterThan(Date.now())
      expect(new Date(trimmed.schedule!.lastDate!).getTime()).toBeLessThan(Date.now())
      expect(ids).toContain(running.id)
      expect(ids).not.toContain(trimmed.id)
    })

    it('reflects the filter in totalDocs, not as a post-read drop', async () => {
      const { body } = await callGeoJson(SELECT)
      expect(body.totalDocs).toBe(body.features!.length)
    })

    it('composes with the caller’s own where', async () => {
      // Each finished one-off below starts at its own hour: one-offs at the same
      // minute in one region are the same class to the duplicate-class rule.
      const finished = await createEvent('Finished Offline', {
        firstDate: '2020-06-01T11:00:00.000Z',
        firstDate_tz: 'Europe/London',
      })

      const ids = await featureIds({ ...SELECT, where: { eventType: { equals: 'online' } } })
      expect(ids).toContain(onlineEventId)
      expect(ids).not.toContain(offlineEventId) // the caller's filter still applies
      expect(ids).not.toContain(finished.id) // …and ours is ANDed on top
    })

    it('cannot be opted out of by a caller’s where on schedule.lastDate', async () => {
      const finished = await createEvent('Finished Unretrievable', {
        firstDate: '2020-07-01T13:00:00.000Z',
        firstDate_tz: 'Europe/London',
      })

      // The opt-out that works on `GET /api/events` must not work here.
      for (const where of [
        { 'schedule.lastDate': { exists: true } },
        { 'schedule.lastDate': { less_than: new Date().toISOString() } },
      ]) {
        expect(await featureIds({ ...SELECT, where })).not.toContain(finished.id)
      }
    })
  })
})
