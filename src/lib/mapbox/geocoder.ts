/**
 * Server-side Mapbox geocoder for the bulk event import and the SYCenters sync.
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

import { withinBox } from '@/lib/geography/bbox'
import { localeLanguages } from '@/lib/locales'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { comparableText } from '@/lib/utilities/comparableText'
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
const REVERSE_URL = 'https://api.mapbox.com/search/geocode/v6/reverse'

/**
 * ⚠ **Three attempts of 8 s bound one request at about 25 s**, and a town lookup
 * asks up to six in turn. The bulk import geocodes four rows at a time inside
 * one job, so a slow lookup holds that job's worker for as long as it takes.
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
 * What one lookup came to, after its retries: the first feature, or
 * a failure every caller passes straight on. `missed` is not among them — it
 * is the caller reading an answer, never the request.
 */
type ForwardAnswer =
  | { status: 'answered'; feature: MapboxFeature | null }
  | Exclude<LookupFailure, { status: 'missed' }>

/** The one rejection `fetchForwardFeature` retries: Mapbox may answer differently. */
class ForwardUnavailable extends Error {}

/** GET the first feature of one `/forward` query. */
async function fetchForwardFeature(query: ForwardQuery, token: string): Promise<ForwardAnswer> {
  return fetchFeature(forwardUrl(query, token))
}

/** GET the first feature, retrying what may answer differently next time. */
async function fetchFeature(url: string): Promise<ForwardAnswer> {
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

/** One query's own parameters; a blank one is left out. */
type ForwardQuery = Record<string, null | string | undefined>

/**
 * What every lookup sends, whichever endpoint it goes to.
 *
 * ⚠ **`permanent` belongs here and nowhere else.** Every lookup URL is
 * assembled past this one, so no lookup can reach Mapbox without the flag —
 * and every answer here is stored (#893).
 */
function lookupParams(query: ForwardQuery, token: string): URLSearchParams {
  const params = new URLSearchParams({
    limit: '1',
    language: 'en',
    permanent: 'true',
    access_token: token,
  })
  for (const [key, value] of Object.entries(query)) {
    if (value?.trim()) params.set(key, value.trim())
  }
  return params
}

/** The `/forward` URL for one query. */
function forwardUrl(query: ForwardQuery, token: string): string {
  return `${GEOCODE_URL}?${lookupParams(query, token).toString()}`
}

/** A lookup for `types` in one country, so same-named places elsewhere don't win. */
function inCountry(types: string, countryCode: string | null | undefined): ForwardQuery {
  return { types, country: countryCode?.toLowerCase() }
}

/**
 * English first, then each language once. ⚠ **Mapbox refuses a list longer than 20.**
 * shortcut: `localeLanguages()` is exactly 20 today, so a 21st is cut in silence: its town
 * named in English, and a row naming a town only in it refused. Then ask in two requests.
 */
function languageList(languages: readonly string[]): string[] {
  return [...new Set(['en', ...languages])].slice(0, 20)
}

/** Every locale's language, which a town lookup asks its answer named in. */
const TOWN_LANGUAGE_LIST = languageList(localeLanguages())
const TOWN_LANGUAGES = TOWN_LANGUAGE_LIST.join(',')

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
  /**
   * The matched feature's own name in each language asked, keyed by ISO 639-1: every locale's
   * for a `place` lookup, English alone for the rest.
   */
  names: Record<string, string>
}

/** Whichever key this Mapbox response spelled a context layer's id with. */
function contextLayerId(entry: MapboxContextLayer | undefined): string | null {
  return entry?.mapbox_id ?? entry?.id ?? null
}

/** The layers that are a town, which a place lookup asks for and is answered with. */
const TOWN_LAYERS: readonly string[] = ['place', 'locality']

interface LookupScope {
  /** The state or province as the row wrote it — a name or a code. */
  region?: string | null
  /** ISO alpha-2 to restrict the search to. */
  countryCode: string
}

/**
 * One lookup, field by field: an address placed by its street, postcode and
 * town; a town alone (an online class has no hall); a postcode alone, which
 * asks where the postcode is and so names no town; or the town a point lies in.
 */
export type GeocodeLocationArgs = LookupScope &
  (
    | { kind: 'address'; address?: string | null; postcode?: string | null; city: string }
    | { kind: 'place'; city: string }
    | { kind: 'postcode'; postcode: string }
    | { kind: 'point'; latitude: number; longitude: number }
  )

/**
 * The layers each lookup may answer with. An address lookup still reaches a
 * street or a town when the street number is unknown, which the caller reads
 * as an approximate answer rather than a miss.
 */
const LOOKUP_TYPES: Record<GeocodeLocationArgs['kind'], string> = {
  address: ['address', 'street', 'postcode', ...TOWN_LAYERS].join(','),
  place: TOWN_LAYERS.join(','),
  postcode: 'postcode',
  point: 'place,locality',
}

/** The v6 structured query for one lookup. */
function structuredQuery(args: GeocodeLocationArgs): ForwardQuery {
  return {
    ...inCountry(LOOKUP_TYPES[args.kind], args.countryCode),
    address_line1: args.kind === 'address' ? args.address : null,
    postcode: 'postcode' in args ? args.postcode : null,
    place: 'city' in args ? args.city : null,
    region: args.region,
  }
}

/** The `/reverse` URL for a point, which is answered with the town around it. */
function reverseUrl(args: Extract<GeocodeLocationArgs, { kind: 'point' }>, token: string): string {
  const params = lookupParams(inCountry(LOOKUP_TYPES.point, args.countryCode), token)
  params.set('longitude', String(args.longitude))
  params.set('latitude', String(args.latitude))
  return `${REVERSE_URL}?${params.toString()}`
}

/** One geocode lookup's answer: the place it found, or why it found none. */
export type GeocodeOutcome = { status: 'found'; location: GeocodedLocation } | LookupFailure

/**
 * Geocode one query to a point and its context, or a point to the town around
 * it. A town lookup keeps only an answer that names the town and lies in the
 * row's state.
 *
 * ⚠ **v6 answers a town it has no match for with another town, not an empty
 * result**, and ungraded: `place=Vikaspuri&region=Delhi` answered Indore, 800 km
 * off, and `Rome, Lazio` Castelli Romani. A namesake can lie in another state,
 * too: `q=Andheri, Maharashtra` answered Assam's.
 */
export async function geocodeLocation(args: GeocodeLocationArgs): Promise<GeocodeOutcome> {
  const token = accessToken()
  if (!token) return { status: 'unconfigured', httpStatus: null }
  if (args.kind === 'point') {
    const reverse = await fetchFeature(reverseUrl(args, token))
    if (reverse.status !== 'answered') return reverse
    return locationOf(reverse.feature)
  }
  // An address lookup needs a street or a town; a postcode alone is the postcode lookup's.
  const asked =
    args.kind === 'postcode'
      ? [args.postcode]
      : [args.city, args.kind === 'address' ? args.address : null]
  if (!asked.some((value) => value?.trim())) return { status: 'missed' }
  if (args.kind === 'place') return lookupTown(args, token)

  const answer = await fetchForwardFeature(structuredQuery(args), token)
  if (answer.status !== 'answered') return answer
  return locationOf(answer.feature)
}

/**
 * The structured query, then free text, with the row's state and then without it: the
 * first answer kept wins.
 */
async function lookupTown(
  args: Extract<GeocodeLocationArgs, { kind: 'place' }>,
  token: string,
): Promise<GeocodeOutcome> {
  // A row's state is not always the one Mapbox files its towns under: Italy's
  // lie in a province, and England is one state, not `South East`.
  const scopes = args.region?.trim() ? [args, { ...args, region: null }] : [args]
  const asks = scopes.flatMap((scope) => [
    structuredQuery(scope),
    // Free text reaches a suburb the structured query misses: `q=Vikaspuri, Delhi`.
    {
      ...inCountry(LOOKUP_TYPES.place, scope.countryCode),
      q: [scope.city, scope.region].flatMap((part) => part?.trim() || []).join(', '),
    },
  ])
  let extent: Promise<ForwardAnswer> | undefined
  const languages = { refused: false }
  for (const query of asks) {
    const answer = await askTown(query, languages, token)
    if (answer.status !== 'answered') return answer
    if (!namesTown(answer.feature, args.city)) continue
    const found = locationOf(answer.feature)
    if (found.status !== 'found' || namesState(answer.feature, args.region)) return found
    // Mapbox may file the town a level below the row's state (`Lazio`) or name that state
    // another way (`Distrito Federal`), so the state's extent decides.
    extent ??= fetchForwardFeature(
      { ...inCountry('region', args.countryCode), q: args.region },
      token,
    )
    const state = await extent
    if (state.status !== 'answered') return state
    const box = state.feature && bboxOf(state.feature)
    if (!box || withinBox(found.location, box)) return found
  }
  return { status: 'missed' }
}

/**
 * One town lookup in every locale's language, so an answer carries the town's
 * exonyms (`Antwerpen` is Antwerp's `nl` name). A language Mapbox does not know
 * refuses the whole list, so a refusal is asked again in English and remembered
 * for `languages`, one lookup's asks — else all four pay it, at nine requests.
 */
async function askTown(
  query: ForwardQuery,
  languages: { refused: boolean },
  token: string,
): Promise<ForwardAnswer> {
  if (languages.refused) return fetchForwardFeature(query, token)
  const answer = await fetchForwardFeature({ ...query, language: TOWN_LANGUAGES }, token)
  if (answer.status !== 'refused') return answer
  const english = await fetchForwardFeature(query, token)
  // The retry asks the same query, so an answer to it convicts the list alone.
  if (english.status === 'answered') languages.refused = true
  return english
}

/** A context layer's name, and its name in each further language the request asked for. */
function layerNames(layer: MapboxContextLayer | undefined): (string | undefined)[] {
  return [layer?.name, ...Object.values(layer?.translations ?? {}).map(({ name }) => name)]
}

/**
 * Whether an answer names the town asked for, in any language asked: its own
 * name or its town's is the asked name, or that plus more words (`New York` →
 * `New York City`) — never fewer, since `Wentworth Falls` is not Wentworth.
 */
function namesTown(feature: MapboxFeature | null, asked: string): boolean {
  const want = comparableText(asked)
  if (!want) return false
  return [feature?.properties?.name, ...layerNames(townLayer(feature))].some((name) => {
    const have = comparableText(name ?? '')
    return have === want || have.startsWith(`${want} `)
  })
}

/** Whether an answer lies in the state the row wrote, if any: by name, in any language, or by code. */
function namesState(feature: MapboxFeature | null, asked: null | string | undefined): boolean {
  const want = comparableText(asked ?? '')
  if (!want) return true
  const region = feature?.properties?.context?.region
  return [...layerNames(region), region?.region_code, region?.region_code_full].some(
    (name) => comparableText(name ?? '') === want,
  )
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
    (featureType && TOWN_LAYERS.includes(featureType)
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
      names: ownNames(feature),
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
 * One stored Mapbox id's own point and names, or why it has none. `isoCode` is a country's or
 * state's own ISO code (`ownIsoCode`), and null for any other kind of place or one Mapbox gives
 * none. `names` is the place's own name in each language Mapbox has one for, keyed by ISO 639-1.
 */
export type PlaceOutcome =
  | {
      status: 'found'
      latitude: number
      longitude: number
      isoCode: string | null
      bbox: RegionBbox
      names: Record<string, string>
    }
  | LookupFailure

/**
 * The point of the place a stored Geocoding v6 `mapbox_id` names, where the atlas places an
 * online class, and its name in every locale's language, from one request.
 *
 * ⚠ **`/forward` with the id as `q` returns that feature, but nothing promises
 * it.** A free-text search over a string that is no known id answers with
 * whatever it resembles, so a point stored from that is a plausible wrong place.
 * An answer counts only when its first feature's `mapbox_id` is the id asked for,
 * which `fetchNamedFeature` is the one home for; any other is a `missed`. No
 * `types` or `country` narrows the lookup: either could exclude the id's feature.
 */
export async function lookupMapboxPlace(mapboxId: string): Promise<PlaceOutcome> {
  const token = accessToken()
  if (!token) return { status: 'unconfigured', httpStatus: null }
  if (!mapboxId.trim()) return { status: 'missed' }

  // A refused language list is asked again in English alone, so the place is at least found.
  let answer = await fetchNamedFeature(mapboxId, TOWN_LANGUAGE_LIST, token)
  if (answer.status === 'refused') answer = await fetchNamedFeature(mapboxId, ['en'], token)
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
    names: ownNames(feature),
  }
}

type ContextLayerName = keyof NonNullable<NonNullable<MapboxFeature['properties']>['context']>

/**
 * A place's own name in each language asked. v6 lists a feature in its own context, so its
 * `translations` sit on the layer of its own `feature_type`.
 */
function ownNames(feature: MapboxFeature | null): Record<string, string> {
  const properties = feature?.properties
  const type = properties?.feature_type as ContextLayerName | undefined
  const own = type ? properties?.context?.[type] : undefined
  const names: Record<string, string> = {}
  for (const [language, translation] of Object.entries(own?.translations ?? {})) {
    if (translation?.name?.trim()) names[language] = translation.name.trim()
  }
  const english = properties?.name?.trim()
  if (english) names.en = english
  return names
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
 * The street and town of the address a stored Geocoding v6 `mapbox_id` names, in
 * each of `languages` (ISO 639-1, English first).
 *
 * ⚠ **Mapbox translates a street only in the first language of a request.** A list
 * asks for the first language's answer plus `translations` of the town, state and
 * country, so one request names the town in every language and the street in
 * English alone. `streetLanguages` is separate because each costs its own request.
 *
 * An answer counts only when its feature is the id asked for, as in
 * `lookupMapboxPlace`. A refused language is left out rather than failing the rest.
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

  let cityLanguages = languageList(args.cityLanguages)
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
  const answer = await fetchForwardFeature({ q: mapboxId, language: languages.join(',') }, token)
  if (answer.status !== 'answered') return answer
  if (answer.feature?.properties?.mapbox_id !== mapboxId) return { status: 'missed' }
  return { status: 'found', feature: answer.feature }
}
