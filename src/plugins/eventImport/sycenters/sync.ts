/**
 * One SYCenters sync: India's centres updated in the last year become
 * unverified classes with no manager, kept in step with SYCenters until a
 * manager adopts them.
 *
 * - A centre in a state whose region has a manager creates nothing. A class
 *   synced there before keeps updating, and is trashed with the rest, until
 *   someone adopts it.
 * - An adopted class (one with a manager) is never touched again.
 * - An unadopted class whose centre left `/cache`, went a year without an
 *   update, came to carry a `sync_platform` or left India is trashed.
 * - A centre SYCenters itself mirrors from elsewhere (`sync_platform`) is never
 *   imported, so neither side imports its own listings back.
 *
 * ⚠ **Only an answer about the centre skips it.** SYCenters or Mapbox being
 * down fails the whole run, before the trash pass, so an outage never reads as
 * every centre having vanished.
 */

import type { CacheCentre, Centre, SyCentersApi } from './api'
import type { IndiaState } from './india'
import type { PayloadRequest } from 'payload'

import { Temporal } from '@js-temporal/polyfill'
import { APIError, ValidationError } from 'payload'

import type { GeocodedLocation } from '@/lib/mapbox/geocoder'
import { makeManualMapboxId } from '@/lib/mapbox/manualLocation'
import type { Event, EventSystemMeta, Region, SupportedTimezones } from '@/payload-types'

import { freeSlug } from '../cities'
import { MAX_FILE_POINT_KM } from '../constants'
import { distanceKm, memoiseGeocode, type Geocode } from '../locate'
import { regionsWhere } from '../regions'
import { inTransaction } from '../rows'
import { importWriteContext } from '../run'
import { timezoneAt } from '../timezone'
import { fieldErrors, reasonsOf } from '../validate'
import { centreEventData, meetsAsCentre, SYNC_SOURCE } from './eventData'
import { INDIA_STATES } from './india'

/** How recently a centre must have changed on SYCenters to be listed. */
const FRESH_DAYS = 365

/** One centre, as the report names it. */
export interface ReportedCentre {
  id: number
  name: string
  eventId?: number
  reason?: string
}

export interface SyncReport {
  dryRun: boolean
  /** India's centres in `/cache`, and those fresh enough and not mirrored. */
  india: number
  eligible: number
  created: ReportedCentre[]
  updated: ReportedCentre[]
  trashed: ReportedCentre[]
  /** Centres with no pin (`lat = lng = 0`), skipped until SYCenters adds one. */
  noLocation: ReportedCentre[]
  failed: ReportedCentre[]
  unchanged: number
  /** Synced classes a manager has adopted, which the sync no longer touches. */
  adopted: number
  /** Centres not created because their state has a manager. */
  managedState: number
  createdRegions: { name: string; level: 'city' | 'region'; parent: string }[]
}

interface Synced {
  id: number
  syncId: string
  manager: unknown
  deletedAt?: null | string
  schedule?: Event['schedule']
  systemMeta?: EventSystemMeta | null
}

interface StateRegion {
  id: number
  name: string
  isoCode: null | string
  mapboxId: string
  managed: boolean
}

/** What one run knows, across its centres. */
interface Run {
  req: PayloadRequest
  api: SyCentersApi
  dryRun: boolean
  geocode: Geocode
  india: { id: number; name: string }
  states: StateRegion[]
  /** City regions by the Mapbox place id each holds, the run's own creates included. */
  cities: Map<string, number>
  report: SyncReport
  /** Stand-in ids for what a dry run would have created. */
  nextDryId: number
}

type Skip = { reasons: string[] }
type Written = { eventId: number; regions: { city?: [string, number]; state?: StateRegion } }

export async function syncSyCenters(args: {
  req: PayloadRequest
  api: SyCentersApi
  dryRun: boolean
  geocode?: Geocode
  now?: Date
}): Promise<SyncReport> {
  const { req, api, dryRun } = args
  const now = args.now ?? new Date()
  const cutoff = new Date(now.getTime() - FRESH_DAYS * 24 * 60 * 60 * 1000)

  const india = await loadIndia(req)
  const centres = (await api.cache()).filter(({ country }) => country === 'India')
  const synced = await loadSynced(req)
  const run: Run = {
    req,
    api,
    dryRun,
    geocode: args.geocode ?? memoiseGeocode(req),
    india,
    states: await loadStates(req, india.id),
    cities: new Map(),
    report: {
      dryRun,
      india: centres.length,
      eligible: 0,
      created: [],
      updated: [],
      trashed: [],
      noLocation: [],
      failed: [],
      unchanged: 0,
      adopted: 0,
      managedState: 0,
      createdRegions: [],
    },
    nextDryId: -1,
  }

  /** Centres still listed: what the trash pass leaves alone. */
  const kept = new Set<string>()
  const names = new Map(centres.map(({ id, name }) => [String(id), name ?? '']))
  for (const cached of centres) {
    if (!isEligible(cached, cutoff)) continue
    run.report.eligible++
    const outcome = await syncCentre(run, cached, synced.get(String(cached.id)))
    if (outcome !== 'vanished') kept.add(String(cached.id))
  }

  for (const event of synced.values()) {
    if (kept.has(event.syncId) || event.deletedAt || event.manager) continue
    if (!dryRun) {
      await req.payload.update({
        collection: 'events',
        id: event.id,
        data: { deletedAt: now.toISOString() },
        overrideAccess: true,
        context: importWriteContext(),
        depth: 0,
      })
    }
    run.report.trashed.push({
      id: Number(event.syncId),
      name: names.get(event.syncId) ?? '',
      eventId: event.id,
    })
  }
  return run.report
}

function isEligible(centre: CacheCentre, cutoff: Date): boolean {
  if (centre.sync_platform?.trim()) return false
  const updated = centre.updated_at ? new Date(centre.updated_at) : null
  return updated !== null && !Number.isNaN(updated.getTime()) && updated >= cutoff
}

async function syncCentre(
  run: Run,
  cached: CacheCentre,
  existing: Synced | undefined,
): Promise<'kept' | 'vanished'> {
  const { report } = run
  const entry: ReportedCentre = { id: cached.id, name: cached.name ?? '', eventId: existing?.id }
  const fail = (reason: string) => {
    report.failed.push({ ...entry, reason })
    return 'kept' as const
  }

  if (existing?.manager) {
    report.adopted++
    return 'kept'
  }
  const state = cached.state ? INDIA_STATES[cached.state] : undefined
  if (!state) return fail(`unknown state "${cached.state ?? ''}"`)
  if (!existing && stateRegionOf(run, { name: state.name })?.managed) {
    report.managedState++
    return 'kept'
  }
  if (!cached.lat || !cached.lng) {
    report.noLocation.push(entry)
    return 'kept'
  }
  if (existing && existing.systemMeta?.sync?.sourceUpdatedAt === cached.updated_at) {
    report.unchanged++
    return 'kept'
  }

  const centre = await run.api.centre(cached.id)
  if (!centre) return 'vanished'

  const placed = await place(run, centre, state)
  if ('reasons' in placed) return fail(placed.reasons.join('; '))
  if (!existing && placed.state?.managed) {
    report.managedState++
    return 'kept'
  }

  const keepSchedule = Boolean(existing?.schedule && meetsAsCentre(existing.schedule, centre))
  const built = centreEventData({
    centre,
    state,
    location: placed.location,
    timezone: placed.timezone,
    today: Temporal.Now.plainDateISO(placed.timezone),
    regionId: placed.cityId ?? 0,
    keepSchedule,
  })
  if (!built.ok) return fail(built.errors.join('; '))
  const data = {
    ...built.data,
    systemMeta: {
      ...existing?.systemMeta,
      sync: { sourceUpdatedAt: centre.updated_at ?? undefined },
    },
  }

  if (run.dryRun) {
    // A city this dry run would create has no id to validate against, so the
    // region is the one field left to the real run.
    const standIn = (placed.cityId ?? 0) <= 0
    const errors = existing
      ? []
      : (await fieldErrors(run.req, createData(data), importWriteContext())).filter(
          (error) => !(standIn && error.startsWith('region:')),
        )
    if (errors.length) return fail(errors.join('; '))
    const regions = await ensureRegions(run, run.req, placed)
    if ('reasons' in regions) return fail(regions.reasons.join('; '))
    remember(run, regions.created)
    ;(existing ? report.updated : report.created).push(entry)
    return 'kept'
  }

  const written = await inTransaction<Written>(run.req, async (rowReq) => {
    const regions = await ensureRegions(run, rowReq, placed)
    if ('reasons' in regions) return regions
    const regionData = { ...data, region: regions.cityId }
    try {
      const doc = existing
        ? await rowReq.payload.update({
            collection: 'events',
            id: existing.id,
            data: { ...regionData, ...(existing.deletedAt ? { deletedAt: null } : {}) } as never,
            trash: true,
            overrideAccess: true,
            locale: 'en',
            depth: 0,
            context: importWriteContext(),
            req: rowReq,
          })
        : await rowReq.payload.create({
            collection: 'events',
            data: createData(regionData) as never,
            draft: false,
            overrideAccess: true,
            locale: 'en',
            depth: 0,
            context: importWriteContext(),
            // A fresh context: memos read before this centre's city existed would miss it.
            req: { ...rowReq, context: {} },
          })
      return { eventId: doc.id, regions: regions.created }
    } catch (error) {
      return { reasons: refusalOf(error) }
    }
  })
  if ('reasons' in written) return fail(written.reasons.join('; '))

  remember(run, written.regions)
  ;(existing ? report.updated : report.created).push({ ...entry, eventId: written.eventId })
  return 'kept'
}

/** Regions a centre created, so the next centre in that town or state files under them. */
function remember(run: Run, { city, state }: Written['regions']): void {
  if (state) run.states.push(state)
  if (city) run.cities.set(city[0], city[1])
}

/** A create's fields beyond the update's: a published class nobody has taken on yet. */
function createData(data: Record<string, unknown>): Record<string, unknown> {
  return { ...data, verificationStage: 'unverified', manager: null, _status: 'published' }
}

/** Where a centre's class goes: its pin, its zone, and its city and state regions, found or to create. */
interface Placement {
  location: GeocodedLocation
  timezone: SupportedTimezones
  cityId: null | number
  state: StateRegion | null
}

async function place(run: Run, centre: Centre, state: IndiaState): Promise<Placement | Skip> {
  const location = await townNear(run, centre, state)
  if ('reasons' in location) return location
  const zone = timezoneAt(location.latitude, location.longitude)
  if (!zone.ok) return { reasons: [zone.error] }

  const cityId = location.placeId ? await cityOf(run, location.placeId) : null
  const stateRegion = stateRegionOf(run, {
    mapboxId: location.stateId,
    isoCode: location.state?.isoCode,
    name: location.state?.name ?? state.name,
  })
  return { location, timezone: zone.timezone, cityId, state: stateRegion }
}

/**
 * How far from a centre's pin the town it names may lie. Asked for a name it
 * has no place for, Mapbox answers with somewhere else entirely (Baner →
 * Indapur, 140 km; anything in Delhi → Indore), so a name counts only near the
 * pin: a city close by, a district — named for its main town — further out.
 */
const CITY_KM = 30
const DISTRICT_KM = MAX_FILE_POINT_KM

/**
 * The town a centre is filed under, at the centre's own pin: its city or
 * district by name, else whatever town Mapbox says the pin lies in. That last
 * is the fallback, not the first ask, because in India it is often a taluk —
 * Pune's western suburbs all lie in "Mulshi".
 */
async function townNear(
  run: Run,
  centre: Centre,
  state: IndiaState,
): Promise<GeocodedLocation | Skip> {
  const pin = { latitude: Number(centre.lat), longitude: Number(centre.lng) }
  // A district comes as SYCenters' own key (`West_Delhi`), and now and then a city too.
  const named = (value: null | string | undefined) => value?.replaceAll('_', ' ').trim()
  const tries = [
    [named(centre.city), CITY_KM],
    [named(centre.district), DISTRICT_KM],
  ] as const
  const scope = { region: state.name, countryCode: 'IN' }
  const asks = [
    ...tries.flatMap(([name, maxKm]) =>
      name ? [{ args: { kind: 'place', city: name, ...scope } as const, maxKm }] : [],
    ),
    { args: { kind: 'point', ...pin, ...scope } as const, maxKm: DISTRICT_KM },
  ]
  for (const { args, maxKm } of asks) {
    const outcome = await run.geocode(args)
    // An outage fails the run, so it never reads as centres that cannot be placed.
    if (outcome.status === 'unconfigured' || outcome.status === 'unavailable') {
      throw new Error(`Mapbox could not be asked where centre ${centre.id} is (${outcome.status})`)
    }
    if (outcome.status === 'found' && distanceKm(pin, outcome.location) <= maxKm) {
      return { ...outcome.location, ...pin, mapboxId: makeManualMapboxId() }
    }
  }
  return { reasons: ["Mapbox knows no town at the centre's pin — check its pin on SYCenters"] }
}

/** The city region a centre is filed under, creating it and its state where missing. */
async function ensureRegions(
  run: Run,
  req: PayloadRequest,
  placed: Placement,
): Promise<{ cityId: number; created: Written['regions'] } | Skip> {
  if (placed.cityId !== null) return { cityId: placed.cityId, created: {} }
  const { location } = placed
  const { placeId, placeName, stateId } = location
  if (!placeId || !placeName) return { reasons: ['Mapbox named no town for this centre'] }

  let state = placed.state
  let createdState: StateRegion | undefined
  if (!state) {
    if (!stateId || !location.state?.name) {
      return { reasons: [`Mapbox named no state for ${placeName}`] }
    }
    const name = location.state.name
    const isoCode = currentIsoCode(location.state.isoCode)
    const id = await createRegion(run, req, {
      level: 'region',
      parent: run.india,
      mapboxId: stateId,
      name,
      isoCode,
    })
    state = { id, name, isoCode, mapboxId: stateId, managed: false }
    createdState = state
  }
  const cityId = await createRegion(run, req, {
    level: 'city',
    parent: state,
    mapboxId: placeId,
    name: placeName,
  })
  return { cityId, created: { city: [placeId, cityId], state: createdState } }
}

/**
 * Mapbox still answers with codes ISO 3166-2 has since replaced, while the
 * outlines a state region draws are keyed by the current ones (`shapeOf`).
 */
const RENAMED_ISO_CODES: Record<string, string> = { 'IN-TS': 'IN-TG' }

function currentIsoCode(code: null | string): null | string {
  return code ? (RENAMED_ISO_CODES[code] ?? code) : null
}

async function createRegion(
  run: Run,
  req: PayloadRequest,
  args: {
    level: 'city' | 'region'
    parent: { id: number; name: string }
    mapboxId: string
    name: string
    isoCode?: null | string
  },
): Promise<number> {
  run.report.createdRegions.push({ name: args.name, level: args.level, parent: args.parent.name })
  if (run.dryRun) return run.nextDryId--
  const region = await req.payload.create({
    collection: 'regions',
    data: {
      level: args.level,
      parent: args.parent.id,
      mapboxId: args.mapboxId,
      name: args.name,
      slug: await freeSlug(req, args.name, args.parent.name),
      ...(args.isoCode ? { isoCode: args.isoCode } : {}),
    },
    overrideAccess: true,
    locale: 'en',
    depth: 0,
    select: { name: true },
    req,
  })
  return region.id
}

async function cityOf(run: Run, placeId: string): Promise<null | number> {
  const known = run.cities.get(placeId)
  if (known !== undefined) return known
  const [held] = await regionsWhere(run.req, { mapboxId: { equals: placeId } })
  if (held) run.cities.set(placeId, held.id)
  return held?.id ?? null
}

/** The state region matching any one of these, read from India's own. */
function stateRegionOf(
  run: Run,
  by: { mapboxId?: null | string; isoCode?: null | string; name?: null | string },
): StateRegion | null {
  const name = by.name?.trim().toLowerCase()
  return (
    run.states.find(
      (state) =>
        (by.mapboxId && state.mapboxId === by.mapboxId) ||
        (by.isoCode && state.isoCode === currentIsoCode(by.isoCode)) ||
        (name && state.name.toLowerCase() === name),
    ) ?? null
  )
}

async function loadIndia(req: PayloadRequest): Promise<{ id: number; name: string }> {
  const [india] = await regionsWhere(req, {
    and: [{ level: { equals: 'country' } }, { isoCode: { equals: 'IN' } }],
  })
  // An outage-grade failure: the tree every class is filed under is missing.
  if (!india) throw new Error('No country region with ISO code IN, so no class can be filed')
  return { id: india.id, name: india.name?.trim() || india.slug }
}

async function loadStates(req: PayloadRequest, indiaId: number): Promise<StateRegion[]> {
  const { docs } = await req.payload.find({
    collection: 'regions',
    where: { and: [{ level: { equals: 'region' } }, { parent: { equals: indiaId } }] },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    select: { name: true, slug: true, isoCode: true, mapboxId: true, managers: true },
    req,
  })
  return (docs as Region[]).map((region) => ({
    id: region.id,
    name: region.name?.trim() || region.slug,
    isoCode: region.isoCode ?? null,
    mapboxId: region.mapboxId,
    managed: (region.managers?.length ?? 0) > 0,
  }))
}

/** Every class synced from SYCenters, trashed ones included, by its SYCenters id. */
async function loadSynced(req: PayloadRequest): Promise<Map<string, Synced>> {
  const { docs } = await req.payload.find({
    collection: 'events',
    where: { syncSource: { equals: SYNC_SOURCE } },
    trash: true,
    depth: 0,
    pagination: false,
    overrideAccess: true,
    select: { syncId: true, manager: true, deletedAt: true, schedule: true, systemMeta: true },
    req,
  })
  return new Map(
    (docs as Event[]).flatMap((doc) =>
      doc.syncId
        ? [
            [
              doc.syncId,
              {
                id: doc.id,
                syncId: doc.syncId,
                manager: doc.manager ?? null,
                deletedAt: doc.deletedAt,
                schedule: doc.schedule,
                systemMeta: doc.systemMeta,
              },
            ] as const,
          ]
        : [],
    ),
  )
}

function refusalOf(error: unknown): string[] {
  if (error instanceof ValidationError) return reasonsOf(error.data.errors)
  if (error instanceof APIError) return [error.message]
  throw error
}
