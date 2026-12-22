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

import { findDuplicateClass } from '@/collections/Events/hooks/refuseDuplicateClass'
import { newEventDefaults } from '@/collections/UserSubmissions/lifecycle/mergeProposal'
import { addDays } from '@/lib/eventVerification/periods'
import type { GeocodedLocation } from '@/lib/mapbox/geocoder'
import type { Event, Region, SupportedTimezones } from '@/payload-types'

import { distanceKm, memoiseGeocode, type Geocode } from '../locate'
import { freeSlug, regionsWhere } from '../regions'
import { importWriteContext, type Skip } from '../run'
import { timezoneAt } from '../timezone'
import { inTransaction } from '../transaction'
import { fieldErrors, reasonsOf } from '../validate'
import { centreEventData, meetsAsCentre, SYNC_SOURCE } from './eventData'
import { INDIA_STATES } from './india'

/** How recently a centre must have changed on SYCenters to be listed. */
const FRESH_DAYS = 365

type ReportedCentre = {
  id: number
  name: string
  eventId?: number
  reason?: string
}

export type SyncReport = {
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

type Synced = Pick<Event, 'id' | 'manager' | 'deletedAt' | 'schedule' | 'systemMeta'>

interface StateRegion {
  id: number
  name: string
  isoCode: null | string
  mapboxId: string
  managed: boolean
}

interface Run {
  req: PayloadRequest
  api: SyCentersApi
  geocode: Geocode
  india: { id: number; name: string }
  states: StateRegion[]
  /** City regions by the Mapbox place id each holds, the run's own creates included. */
  cities: Map<string, number>
  report: SyncReport
}

/** The regions a centre's write created, for the next centre to file under. */
interface Created {
  state?: StateRegion
  city?: { placeId: string; id: number; name: string; parent: string }
}

export async function syncSyCenters(args: {
  req: PayloadRequest
  api: SyCentersApi
  dryRun: boolean
  geocode?: Geocode
  now?: Date
}): Promise<SyncReport> {
  const { req, api, dryRun } = args
  const now = args.now ?? new Date()
  const cutoff = addDays(now, -FRESH_DAYS)

  const india = await loadIndia(req)
  const centres = (await api.cache()).filter(({ country }) => country === 'India')
  const synced = await loadSynced(req)
  const run: Run = {
    req,
    api,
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

  for (const [syncId, event] of synced) {
    if (kept.has(syncId) || event.deletedAt || event.manager) continue
    if (!dryRun) {
      await req.payload.update({
        collection: 'events',
        id: event.id,
        data: { deletedAt: now.toISOString() },
        overrideAccess: true,
        context: importWriteContext(),
        depth: 0,
        select: { syncId: true },
      })
    }
    run.report.trashed.push({
      id: Number(syncId),
      name: names.get(syncId) ?? '',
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
  const fail = (...reasons: string[]) => {
    report.failed.push({ ...entry, reason: reasons.join('; ') })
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
  if ('reasons' in placed) return fail(...placed.reasons)
  if (!existing && placed.state?.managed) {
    report.managedState++
    return 'kept'
  }

  const built = centreEventData({
    centre,
    state,
    location: placed.location,
    timezone: placed.timezone,
    today: Temporal.Now.plainDateISO(placed.timezone),
    keepSchedule: Boolean(existing?.schedule && meetsAsCentre(existing.schedule, centre)),
  })
  if (!built.ok) return fail(built.error)
  const data = {
    ...built.data,
    systemMeta: {
      ...existing?.systemMeta,
      sync: { sourceUpdatedAt: centre.updated_at ?? undefined },
    },
  }

  const written = await inTransaction<{ created: Created; eventId?: number }>(
    run.req,
    async (rowReq) => {
      try {
        const regions = await ensureRegions(run, rowReq, placed)
        if ('reasons' in regions) return regions
        const write = { ...data, region: regions.cityId }
        if (report.dryRun) {
          const reasons = existing ? [] : await refusals(rowReq, createData(write), regions.cityId)
          return reasons.length ? { reasons } : { created: regions.created, eventId: existing?.id }
        }
        // A fresh context: memos read before this centre's city existed would miss it.
        const writeReq = { ...rowReq, context: {} }
        if (existing) {
          await rowReq.payload.update({
            collection: 'events',
            id: existing.id,
            data: { ...write, ...(existing.deletedAt ? { deletedAt: null } : {}) } as never,
            trash: true,
            overrideAccess: true,
            locale: 'en',
            depth: 0,
            select: { syncId: true },
            context: importWriteContext(),
            req: writeReq,
          })
          return { created: regions.created, eventId: existing.id }
        }
        const doc = await rowReq.payload.create({
          collection: 'events',
          data: createData(write) as never,
          draft: false,
          overrideAccess: true,
          locale: 'en',
          depth: 0,
          select: { syncId: true },
          context: importWriteContext(),
          req: writeReq,
        })
        return { created: regions.created, eventId: doc.id }
      } catch (error) {
        return { reasons: refusalOf(error) }
      }
    },
  )
  if ('reasons' in written) return fail(...written.reasons)

  remember(run, written.created)
  ;(existing ? report.updated : report.created).push({ ...entry, eventId: written.eventId })
  return 'kept'
}

/** The regions a centre created, for the next centre in that town or state, and for the report. */
function remember(run: Run, { state, city }: Created): void {
  if (state) {
    run.states.push(state)
    run.report.createdRegions.push({ name: state.name, level: 'region', parent: run.india.name })
  }
  if (city) {
    run.cities.set(city.placeId, city.id)
    run.report.createdRegions.push({ name: city.name, level: 'city', parent: city.parent })
  }
}

/** A create's fields beyond the update's: the contract every new listing shares, unadopted. */
function createData(data: Record<string, unknown>): Record<string, unknown> {
  return { ...newEventDefaults(data, null), ...data }
}

/**
 * What the real create would refuse, for a dry run that makes none. A city the
 * run has yet to create has no id to check, so its region is left to the real run.
 */
async function refusals(
  req: PayloadRequest,
  data: Record<string, unknown>,
  cityId: number,
): Promise<string[]> {
  const reasons = await fieldErrors(req, data, importWriteContext(), {
    skipPaths: cityId > 0 ? [] : ['region'],
  })
  if (reasons.length) return reasons
  const twin = await findDuplicateClass(req, data as Partial<Event>)
  return twin ? [`repeats the class "${twin.label}" already listed`] : []
}

/** A centre's pin, its zone, and its city and state regions, found or to create. */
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
const DISTRICT_KM = 100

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
  const named = (value: null | string | undefined) => value?.replaceAll('_', ' ').trim() ?? ''
  const scope = { region: state.name, countryCode: 'IN' }
  const asks = [
    { args: { kind: 'place', city: named(centre.city), ...scope }, maxKm: CITY_KM },
    { args: { kind: 'place', city: named(centre.district), ...scope }, maxKm: DISTRICT_KM },
    { args: { kind: 'point', ...pin, countryCode: 'IN' }, maxKm: DISTRICT_KM },
  ] as const
  for (const { args, maxKm } of asks) {
    const outcome = await run.geocode(args)
    // An outage fails the run, so it never reads as centres that cannot be placed.
    if (outcome.status === 'unconfigured' || outcome.status === 'unavailable') {
      throw new Error(`Mapbox could not be asked where centre ${centre.id} is (${outcome.status})`)
    }
    if (outcome.status === 'found' && distanceKm(pin, outcome.location) <= maxKm) {
      return { ...outcome.location, ...pin }
    }
  }
  return { reasons: ["Mapbox knows no town at the centre's pin — check its pin on SYCenters"] }
}

/** The city region a centre is filed under, creating it and its state where missing. */
async function ensureRegions(
  run: Run,
  req: PayloadRequest,
  placed: Placement,
): Promise<{ cityId: number; created: Created } | Skip> {
  if (placed.cityId !== null) return { cityId: placed.cityId, created: {} }
  const { placeId, placeName, stateId, state: mapboxState } = placed.location
  if (!placeId || !placeName) return { reasons: ['Mapbox named no town for this centre'] }

  const created: Created = {}
  let state = placed.state
  if (!state) {
    if (!stateId || !mapboxState?.name)
      return { reasons: [`Mapbox named no state for ${placeName}`] }
    const { name } = mapboxState
    const isoCode = currentIsoCode(mapboxState.isoCode)
    const id = await createRegion(run, req, {
      level: 'region',
      parent: run.india,
      mapboxId: stateId,
      name,
      isoCode,
    })
    state = created.state = { id, name, isoCode, mapboxId: stateId, managed: false }
  }
  const cityId = await createRegion(run, req, {
    level: 'city',
    parent: state,
    mapboxId: placeId,
    name: placeName,
  })
  created.city = { placeId, id: cityId, name: placeName, parent: state.name }
  return { cityId, created }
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
  // A dry run's stand-in, which no stored region has.
  if (run.report.dryRun) return -1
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
    // The schedule's stored fields only: its virtual ones compute every date the class meets.
    select: {
      syncId: true,
      manager: true,
      deletedAt: true,
      systemMeta: true,
      schedule: { firstDate: true, firstDate_tz: true, weekdays: true },
    },
    req,
  })
  return new Map(
    (docs as Event[]).flatMap((doc) => (doc.syncId ? [[doc.syncId, doc] as const] : [])),
  )
}

function refusalOf(error: unknown): string[] {
  if (error instanceof ValidationError) return reasonsOf(error.data.errors)
  if (error instanceof APIError) return [error.message]
  throw error
}
