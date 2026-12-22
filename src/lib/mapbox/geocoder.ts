/**
 * Server-side Mapbox forward-geocoder for the bulk event import.
 *
 * One row's postal address, or an online class's town alone, resolves to a
 * point plus the town around it — the town is what picks the city region a
 * class is filed under.
 *
 * ⚠ **Every lookup here is Geocoding v6 asked for as permanent, because every
 * answer is stored.** The Search Box API publishes no `permanent` parameter at
 * all — its answers are temporary-use only short of an account-level agreement
 * with Mapbox — so a column written from one may not be kept (#893).
 */

import pRetry from 'p-retry'

import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { isRecord } from '@/lib/utilities/isRecord'
import type { RegionBbox } from '@/payload-types'

import {
  bboxOf,
  type MapboxContextLayer,
  type MapboxFeature,
  type MapboxMatchCode,
  ownIsoCode,
} from './feature'

/**
 * Geocoding v6, which every lookup in this file runs against.
 *
 * ⚠ **Not Search Box, because Search Box is a type-ahead.** Handed one line —
 * `Hansaring 22, Köln, NRW, 50670` — it put Köln in Kiel: the right street in the
 * wrong town. v6 takes the street, postcode, town and state as separate fields.
 */
const GEOCODE_URL = 'https://api.mapbox.com/search/geocode/v6/forward'

/**
 * ⚠ **Three attempts of 8 s bound one row at about 25 s.** The bulk import
 * geocodes four rows at a time inside one job, so a slow lookup holds that
 * job's worker for as long as it takes.
 */
const MAX_ATTEMPTS = 3
const ATTEMPT_TIMEOUT_MS = 8_000
const BASE_BACKOFF_MS = 500

/**
 * Every way a lookup here comes back with no place, shared by the types below.
 *
 * ⚠ **A caller must not collapse `unavailable` or `unconfigured` into a row
 * error**: that turns minutes of trouble, or one missing variable, into rows a
 * volunteer can only fix by re-uploading the file.
 */
type LookupFailure =
  /** A fact about the query: it names a place, or an id, Mapbox has none for. Final. */
  | { status: 'missed' }
  /**
   * Mapbox rejected the query itself (`httpStatus` says how), which asking again
   * cannot change. `message` is its own reason, e.g. `Query too long - 21/20 tokens`.
   */
  | { status: 'refused'; httpStatus: number; message: null | string }
  /** A fact about us, not the query: the retries ran out. */
  | { status: 'unavailable' }
  /** This deployment: no token (`httpStatus` null), or one Mapbox rejects (401/403). */
  | { status: 'unconfigured'; httpStatus: number | null }

/**
 * What one `/forward` lookup came to, after its retries: the first feature, or
 * a failure every caller passes straight on. `missed` is not among them — it
 * is the caller reading an answer, never the request.
 */
type ForwardAnswer =
  | { status: 'answered'; feature: MapboxFeature | null }
  | Exclude<LookupFailure, { status: 'missed' }>

/** The one rejection `fetchForwardFeature` retries: Mapbox may answer differently. */
class ForwardUnavailable extends Error {}

/** GET the first feature, retrying what may answer differently next time. */
async function fetchForwardFeature(url: string): Promise<ForwardAnswer> {
  try {
    return await pRetry(
      async () => {
        const answer = await attemptForward(url)
        if (!answer) throw new ForwardUnavailable()
        return answer
      },
      {
        // `MAX_ATTEMPTS` counts attempts; `retries` counts the ones after the first.
        retries: MAX_ATTEMPTS - 1,
        minTimeout: BASE_BACKOFF_MS,
        shouldRetry: ({ error }) => error instanceof ForwardUnavailable,
      },
    )
  } catch {
    return { status: 'unavailable' }
  }
}

/** One request, or null when it is worth asking again. */
async function attemptForward(url: string): Promise<ForwardAnswer | null> {
  let res: Response
  try {
    res = await fetch(url, {
      signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS),
    })
  } catch {
    return null
  }
  if (res.status === 401 || res.status === 403) {
    return { status: 'unconfigured', httpStatus: res.status }
  }
  if (res.status === 408 || res.status === 429 || res.status >= 500) return null
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null)
    const message = isRecord(body) && typeof body.message === 'string' ? body.message : null
    return { status: 'refused', httpStatus: res.status, message }
  }

  // ⚠ A body that did not arrive whole is not an empty result. The timeout
  // still runs while it streams, so an abort lands here as easily as at the
  // fetch — and reading it as "no features" is a permanent miss for a row
  // Mapbox never got to answer.
  const data: unknown = await res.json().catch(() => null)
  if (!isRecord(data) || !Array.isArray(data.features)) return null
  return { status: 'answered', feature: (data.features[0] as MapboxFeature | undefined) ?? null }
}

/**
 * ⚠ **The literal read, not `serverEnv`.** The admin's address picker reads
 * this key in the browser, where a literal member expression is the only form
 * Next substitutes (#760), so both readers spell it one way.
 */
function accessToken(): string | null {
  return process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN || null
}

/**
 * What every lookup in this file sends.
 *
 * ⚠ **`permanent` belongs here and nowhere else.** Every `/forward` URL is
 * assembled past this one, so no lookup can reach Mapbox without the flag —
 * and every answer here is stored (#893).
 */
function baseParams(
  types: null | string,
  countryCode: string | null | undefined,
  token: string,
): URLSearchParams {
  const params = new URLSearchParams({
    limit: '1',
    language: 'en',
    permanent: 'true',
    access_token: token,
  })
  // Both are null for a lookup by stored id, which narrows by neither.
  if (types) params.set('types', types)
  // Restrict to the country so same-named places elsewhere don't win.
  if (countryCode) params.set('country', countryCode.toLowerCase())
  return params
}

/**
 * One geocoded address or city: the point, the matched feature, and the town
 * it sits in. The town is what picks the city region a class is filed under.
 */
export interface GeocodedLocation {
  /**
   * The matched feature's own id, for a later `retrieve` or an address's `mapboxId` —
   * or a `manual-` id for a point the caller supplied rather than Mapbox matched.
   * `AddressSearchField` reads the same id-space, so an id stored here is one the
   * admin picker can land on too.
   */
  mapboxId: string | null
  /** Mapbox's `feature_type`: `address`, `street`, `postcode`, `place`, `locality`… */
  featureType: string | null
  latitude: number
  longitude: number
  /** The `place` layer — the town or city, as Mapbox names it. */
  placeName: string | null
  /** The `place` layer's own id, which a city region's `mapboxId` holds. */
  placeId: string | null
  /** The postcode the answer lies in: a postcode answer's own name, else its `postcode` layer. */
  postcode: string | null
  /** The `region` layer's id — the state or province, which a region's `mapboxId` holds. */
  stateId: string | null
  /** The `country` layer's id, which a country region's `mapboxId` holds. */
  countryId: string | null
  /**
   * v6's grade of an `address` answer, field by field. Null for every coarser
   * feature, so whether a coarser answer is the row's own place is the caller's
   * question (`eventImport/locate.ts`).
   */
  matchCode: MapboxMatchCode | null
  /** What Mapbox matched, in one line — shown to a volunteer whose row it is refused for. */
  fullAddress: string | null
}

/** Whichever key this Mapbox response spelled a context layer's id with. */
function contextLayerId(entry: MapboxContextLayer | undefined): string | null {
  return entry?.mapbox_id ?? entry?.id ?? null
}

/** The `feature_type`s that are a town, which a place lookup is answered with. */
const TOWN_FEATURE_TYPES = new Set(['place', 'locality'])

interface LookupScope {
  /** The state or province as the row wrote it — a name or a code. */
  region?: string | null
  /** ISO alpha-2 to restrict the search to. */
  countryCode: string
}

/**
 * One lookup, field by field: an address placed by its street, postcode and
 * town; a town alone (an online class has no hall); or a postcode alone,
 * which asks where the postcode is and so names no town.
 */
export type GeocodeLocationArgs = LookupScope &
  (
    | { kind: 'address'; address?: string | null; postcode?: string | null; city: string }
    | { kind: 'place'; city: string }
    | { kind: 'postcode'; postcode: string }
  )

/**
 * The layers each lookup may answer with. An address lookup still reaches a
 * street or a town when the street number is unknown, which the caller reads
 * as an approximate answer rather than a miss.
 */
const LOOKUP_TYPES: Record<GeocodeLocationArgs['kind'], string> = {
  address: 'address,street,postcode,place,locality',
  place: 'place,locality',
  postcode: 'postcode',
}

/** The v6 structured query for one lookup: its own fields, blanks skipped. */
function lookupUrl(args: GeocodeLocationArgs, token: string): string {
  const params = baseParams(LOOKUP_TYPES[args.kind], args.countryCode, token)
  const fields: Record<string, null | string | undefined> = {
    address_line1: args.kind === 'address' ? args.address : null,
    postcode: 'postcode' in args ? args.postcode : null,
    place: 'city' in args ? args.city : null,
    region: args.region,
  }
  for (const [key, value] of Object.entries(fields)) {
    if (value?.trim()) params.set(key, value.trim())
  }
  return `${GEOCODE_URL}?${params.toString()}`
}

/** One geocode lookup's answer: the place it found, or why it found none. */
export type GeocodeOutcome = { status: 'found'; location: GeocodedLocation } | LookupFailure

/**
 * Forward-geocode one query to a point and its context. A town lookup answers
 * only with the town it names, else a miss (`namesTown`).
 */
export async function geocodeLocation(args: GeocodeLocationArgs): Promise<GeocodeOutcome> {
  const token = accessToken()
  if (!token) return { status: 'unconfigured', httpStatus: null }
  // An address lookup needs a street or a town; a postcode alone is the postcode lookup's.
  const asked =
    args.kind === 'postcode'
      ? [args.postcode]
      : [args.city, args.kind === 'address' ? args.address : null]
  if (!asked.some((value) => value?.trim())) return { status: 'missed' }

  const answer = await fetchForwardFeature(lookupUrl(args, token))
  if (answer.status !== 'answered') return answer
  if (args.kind !== 'place' || namesTown(answer.feature, args.city)) {
    return locationOf(answer.feature)
  }
  return confirmTown(args, answer.feature, token)
}

/**
 * A town lookup whose structured answer is another town's name — a stranger,
 * or this town's exonym. Asked again as free text, then both ways without the
 * state, an answer is kept only when it names the town and lies in the row's
 * state, by name or by Mapbox's extent of it.
 *
 * ⚠ **The free text alone is no better.** `q=Andheri, Maharashtra` answers an
 * Andheri in Assam, and `place=Taguatinga` without its state the namesake in
 * Tocantins, 700 km from the one in Brasília.
 */
async function confirmTown(
  args: LookupScope & { city: string },
  structured: MapboxFeature | null,
  token: string,
): Promise<GeocodeOutcome> {
  const freeText = await fetchForwardFeature(townUrl(args, token))
  if (freeText.status !== 'answered') return freeText
  // Two lookups landing on one town is an exonym: `Padova` is answered `Padua` both ways.
  const agreed = contextLayerId(townLayer(structured))
  if (agreed && agreed === contextLayerId(townLayer(freeText.feature))) {
    return locationOf(structured)
  }

  let state: Promise<StateExtent> | undefined
  const confirm = async (feature: MapboxFeature | null): Promise<GeocodeOutcome | null> => {
    if (!namesTown(feature, args.city)) return null
    if (namesState(feature, args.region)) return locationOf(feature)
    state ??= stateExtent(args, token)
    const extent = await state
    if (extent.status !== 'answered') return extent
    return !extent.bbox || withinBox(feature, extent.bbox) ? locationOf(feature) : null
  }

  const kept = await confirm(freeText.feature)
  if (kept || !args.region?.trim()) return kept ?? { status: 'missed' }

  // A row's state is not always the one Mapbox files its towns under: Italy's
  // towns lie in a province (`Rome, Lazio` answered Castelli Romani), and
  // England is one state, not `South East`. The state's extent still decides.
  const stateless = { ...args, region: null }
  for (const url of [
    lookupUrl({ ...stateless, kind: 'place' }, token),
    townUrl(stateless, token),
  ]) {
    const answer = await fetchForwardFeature(url)
    if (answer.status !== 'answered') return answer
    const confirmed = await confirm(answer.feature)
    if (confirmed) return confirmed
  }
  return { status: 'missed' }
}

/** A town lookup as free text, `q=Vikaspuri, Delhi`: it reaches suburbs the structured one misses. */
function townUrl(scope: LookupScope & { city: string }, token: string): string {
  const params = baseParams(LOOKUP_TYPES.place, scope.countryCode, token)
  params.set('q', [scope.city, scope.region].flatMap((part) => part?.trim() || []).join(', '))
  return `${GEOCODE_URL}?${params.toString()}`
}

/** A name as two spellings of it compare: accents, case and punctuation dropped. */
function comparable(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * Whether an answer to a town lookup is the town asked for: its own name, or
 * the town it lies in, is the asked name, or one is the other plus more words
 * (`New York` → `New York City`, `Delhi` → `Delhi Cantonment`).
 *
 * ⚠ **v6 answers a `place` it has no match for with an unrelated town, not an
 * empty result.** `place=Vikaspuri&region=Delhi&country=in` and even `place=Delhi`
 * answer Indore, and `place=Baner&region=Maharashtra` answers Indapur, 140 km
 * off — and a town answer carries no `match_code` to grade it. Only the name
 * says whether it is the town asked for.
 */
function namesTown(feature: MapboxFeature | null, asked: string): boolean {
  const want = comparable(asked)
  if (!want) return false
  const properties = feature?.properties
  const names = [
    properties?.name,
    properties?.name_preferred,
    properties?.context?.place?.name,
    properties?.context?.locality?.name,
  ]
  return names.some((name) => {
    const have = name ? comparable(name) : ''
    return (
      have !== '' && (have === want || have.startsWith(`${want} `) || want.startsWith(`${have} `))
    )
  })
}

/** Whether an answer's state is the one the row wrote, by name or ISO code. */
function namesState(feature: MapboxFeature | null, asked: null | string | undefined): boolean {
  const want = asked ? comparable(asked) : ''
  if (!want) return true
  const region = feature?.properties?.context?.region
  return [region?.name, region?.region_code, region?.region_code_full].some(
    (name) => name !== undefined && comparable(name) === want,
  )
}

/** Where the row's state lies, or a null box for a state Mapbox does not know. */
type StateExtent =
  { status: 'answered'; bbox: RegionBbox } | Exclude<LookupFailure, { status: 'missed' }>

/**
 * The extent of the state the row wrote, as Mapbox's own state of that name.
 * It is what a town confirms against when the row spells its state another way
 * (`Toscana` for Tuscany, `Distrito Federal` for Federal District).
 */
async function stateExtent(scope: LookupScope, token: string): Promise<StateExtent> {
  const params = baseParams('region', scope.countryCode, token)
  params.set('q', scope.region?.trim() ?? '')
  const answer = await fetchForwardFeature(`${GEOCODE_URL}?${params.toString()}`)
  if (answer.status !== 'answered') return answer
  return { status: 'answered', bbox: answer.feature ? bboxOf(answer.feature) : null }
}

/** Whether an answer's point lies in a box, one that crosses the antimeridian included. */
function withinBox(
  feature: MapboxFeature | null,
  [west, south, east, north]: [number, number, number, number],
): boolean {
  const [longitude, latitude] = feature?.geometry?.coordinates ?? []
  if (latitude === undefined || longitude === undefined) return false
  if (latitude < south || latitude > north) return false
  return west <= east
    ? longitude >= west && longitude <= east
    : longitude >= west || longitude <= east
}

/**
 * The town an answer lies in. `locality` carries the town where a country files
 * one below `place`, so it is read as the city wherever `place` is absent rather
 * than left blank. A town that is itself the match has no layer above it naming
 * it, so it stands for its own city.
 */
function townLayer(feature: MapboxFeature | null): MapboxContextLayer | undefined {
  const properties = feature?.properties
  const featureType = properties?.feature_type
  return (
    properties?.context?.place ??
    (featureType && TOWN_FEATURE_TYPES.has(featureType)
      ? { mapbox_id: properties?.mapbox_id, name: properties?.name }
      : undefined) ??
    properties?.context?.locality
  )
}

/** One answer as the import reads it, or a miss when it carries no point. */
function locationOf(feature: MapboxFeature | null): GeocodeOutcome {
  const coordinates = feature?.geometry?.coordinates
  // A feature without a point is a miss rather than an answer: the zone and
  // every duplicate rule read the point, so there is nothing to place.
  if (!coordinates) return { status: 'missed' }

  const properties = feature?.properties
  const context = properties?.context
  const featureType = properties?.feature_type ?? null
  const place = townLayer(feature)

  return {
    status: 'found',
    location: {
      mapboxId: properties?.mapbox_id ?? null,
      featureType,
      longitude: coordinates[0],
      latitude: coordinates[1],
      placeName: place?.name ?? null,
      placeId: contextLayerId(place),
      postcode: (featureType === 'postcode' ? properties?.name : context?.postcode?.name) ?? null,
      stateId: contextLayerId(context?.region),
      countryId: contextLayerId(context?.country),
      matchCode: (featureType === 'address' && properties?.match_code) || null,
      fullAddress: properties?.full_address ?? null,
    },
  }
}

/**
 * Whether v6 doubts the address it answered with: the town or postcode it
 * matched is not the one asked for, or its own grade is low.
 */
export function isDoubtfulAddress(matchCode: MapboxMatchCode): boolean {
  return (
    matchCode.place === 'unmatched' ||
    matchCode.postcode === 'unmatched' ||
    matchCode.confidence === 'low'
  )
}

/**
 * The id Mapbox matched, but only where it matched an `address` feature — a
 * single street number — that v6 does not doubt, and null for every coarser
 * `feature_type`. A hand-entered point's `manual-` id passes through.
 *
 * ⚠ **A feature id names what Mapbox matched, not what was asked for.** A
 * lookup that reaches only the street or the town answers with that street's
 * or town's id, and storing it would put the place at the end of the road.
 * Every caller that writes an address's id reads it through here.
 */
export function addressFeatureMapboxId(location: GeocodedLocation): string | null {
  if (isManualMapboxId(location.mapboxId)) return location.mapboxId
  if (location.featureType !== 'address') return null
  return location.matchCode && isDoubtfulAddress(location.matchCode) ? null : location.mapboxId
}

/**
 * One stored Mapbox id's own point, or why it has none. `isoCode` is a country's or state's own
 * ISO code (`ownIsoCode`), and null for any other kind of place or one Mapbox gives none.
 */
export type PointOutcome =
  | {
      status: 'found'
      latitude: number
      longitude: number
      isoCode: string | null
      bbox: RegionBbox
    }
  | LookupFailure

/**
 * The point of the place a stored Geocoding v6 `mapbox_id` names — a region's
 * own point, which the atlas places an online class at.
 *
 * ⚠ **`/forward` with the id as `q` returns that feature, but nothing promises
 * it.** A free-text search over a string that is no known id answers with
 * whatever it resembles, so a point stored from that is a plausible wrong place.
 * An answer counts only when its first feature's `mapbox_id` is the id asked for,
 * which `fetchNamedFeature` is the one home for; any other is a `missed`. No
 * `types` or `country` narrows the lookup: either could exclude the id's feature.
 */
export async function lookupMapboxPoint(mapboxId: string): Promise<PointOutcome> {
  const token = accessToken()
  if (!token) return { status: 'unconfigured', httpStatus: null }
  if (!mapboxId.trim()) return { status: 'missed' }

  const answer = await fetchNamedFeature(mapboxId, ['en'], token)
  if (answer.status !== 'found') return answer

  const feature = answer.feature
  const coordinates = feature.geometry?.coordinates
  if (!coordinates) return { status: 'missed' }
  const [longitude, latitude] = coordinates
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { status: 'missed' }
  return {
    status: 'found',
    latitude,
    longitude,
    isoCode: ownIsoCode(feature) ?? null,
    bbox: bboxOf(feature),
  }
}

/** An address's street and town as Mapbox names them in one language. */
export interface PlaceNames {
  street: string | null
  city: string | null
}

/**
 * What `lookupAddressNames` found: the names in each language asked for that
 * Mapbox answered, keyed by the language code asked with.
 */
export type AddressNamesOutcome =
  { status: 'found'; names: Record<string, PlaceNames> } | LookupFailure

/**
 * ⚠ **Mapbox refuses a list longer than this** ("options.language should be a
 * list of no more than 20 languages").
 */
const MAX_LANGUAGES = 20

/**
 * The street and town of the address a stored Geocoding v6 `mapbox_id` names, in
 * each of `languages` (ISO 639-1, English first).
 *
 * ⚠ **Mapbox translates a street only in the first language of a request.** A list
 * asks for the first language's answer plus `translations` of the town, state and
 * country, so one request names the town in every language and the street in
 * English alone. `streetLanguages` is separate because each costs its own request.
 *
 * An answer counts only when its feature is the id asked for, as in
 * `lookupMapboxPoint`. A refused language is left out rather than failing the rest.
 */
export async function lookupAddressNames(args: {
  mapboxId: string
  /** Every language the town is wanted in. English first, or prepended. */
  cityLanguages: readonly string[]
  /** The languages beyond English a street is wanted in. */
  streetLanguages: readonly string[]
}): Promise<AddressNamesOutcome> {
  const token = accessToken()
  if (!token) return { status: 'unconfigured', httpStatus: null }
  const mapboxId = args.mapboxId.trim()
  if (!mapboxId) return { status: 'missed' }

  // shortcut: one request while our base languages fit Mapbox's 20 — the slice
  // truncates in silence, and a truncated locale keeps the English town with
  // nothing said. Split the town lookup into two requests when a 21st lands.
  let cityLanguages = [...new Set(['en', ...args.cityLanguages])].slice(0, MAX_LANGUAGES)
  let first = await fetchNamedFeature(mapboxId, cityLanguages, token)
  // A language Mapbox does not know refuses the whole list, so the town keeps
  // its English name everywhere rather than the address going unnamed.
  if (first.status === 'refused' && cityLanguages.length > 1) {
    cityLanguages = ['en']
    first = await fetchNamedFeature(mapboxId, cityLanguages, token)
  }
  if (first.status !== 'found') return first

  const names: Record<string, PlaceNames> = { en: placeNamesOf(first.feature) }
  const place = first.feature.properties?.context?.place
  for (const language of cityLanguages) {
    if (language === 'en') continue
    names[language] = { street: null, city: place?.translations?.[language]?.name ?? null }
  }

  for (const language of new Set(args.streetLanguages)) {
    if (language === 'en') continue
    const answer = await fetchNamedFeature(mapboxId, [language], token)
    if (answer.status === 'found') {
      names[language] = placeNamesOf(answer.feature)
      continue
    }
    // Asking again cannot change these, and the other languages still stand.
    if (answer.status === 'missed' || answer.status === 'refused') continue
    return answer
  }

  return { status: 'found', names }
}

/** The street and town one answer names, read as the admin picker reads them. */
function placeNamesOf(feature: MapboxFeature): PlaceNames {
  const properties = feature.properties
  return {
    street: properties?.context?.address?.name ?? properties?.name ?? null,
    city: properties?.context?.place?.name ?? null,
  }
}

/** One lookup by stored id in `languages`, kept only when it answers with that id. */
async function fetchNamedFeature(
  mapboxId: string,
  languages: readonly string[],
  token: string,
): Promise<{ status: 'found'; feature: MapboxFeature } | LookupFailure> {
  const params = baseParams(null, null, token)
  params.set('q', mapboxId)
  params.set('language', languages.join(','))
  const answer = await fetchForwardFeature(`${GEOCODE_URL}?${params.toString()}`)
  if (answer.status !== 'answered') return answer
  if (answer.feature?.properties?.mapbox_id !== mapboxId) return { status: 'missed' }
  return { status: 'found', feature: answer.feature }
}
