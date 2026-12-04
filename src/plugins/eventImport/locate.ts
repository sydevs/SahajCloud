/**
 * Where a row's class is: Mapbox's answer to its address, kept only when it
 * agrees with the row's own postcode or town — or, when the import trusts the
 * file, the row's own point.
 *
 * ⚠ **Mapbox's first answer is not evidence of anything.** Asked for an Indian
 * address it holds no street for, v6 answered with a `street` of the same name
 * in another town — Bidar's class in Bengaluru, 550 km off — and grades only an
 * `address` answer, so nothing in the answer itself says so. Where the answer
 * cannot vouch for itself, the row's postcode stands in for the address,
 * pinned at its centre, and only if it lies in the row's town.
 *
 * ⚠ **Only a miss or a refusal is about the row.** The geocoder being down or
 * unconfigured throws, which fails the whole import with that sentence; a row
 * error there would send the volunteer fixing addresses that are fine.
 */

import type { RawImportRow } from './csv/columns'
import type { PayloadRequest } from 'payload'

import { APIError } from 'payload'

import type { GeocodedLocation, GeocodeLocationArgs, GeocodeOutcome } from '@/lib/mapbox/geocoder'
import { geocodeLocation, isDoubtfulAddress } from '@/lib/mapbox/geocoder'
import { makeManualMapboxId } from '@/lib/mapbox/manualLocation'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

export type Geocode = (args: GeocodeLocationArgs) => Promise<GeocodeOutcome>

type LocateResult = { ok: true; location: GeocodedLocation } | { ok: false; error: string }

interface LocateOptions {
  /** The import's "trust coordinates" choice: a row's own point wins over the address lookup. */
  trustCoordinates?: boolean
}

/** How far a trusted file point may lie from its row's town centre. */
const MAX_FILE_POINT_KM = 100

/** `Query too long - 21/20 tokens`, which v6 answers a long address with as a 422. */
const TOO_LONG_RE = /too long\D+(\d+)\s*\/\s*(\d+)/i

/**
 * One request per distinct lookup for a whole run: every row of a town asks
 * for the same town, and rows of one street often for the same postcode.
 */
export function memoiseGeocode(req: PayloadRequest, geocode: Geocode = geocodeLocation): Geocode {
  return (args) => memoizeOnRequest(req, `geocode:${JSON.stringify(args)}`, () => geocode(args))
}

/** Find a row's place, or the one sentence saying why it cannot be placed. */
export async function locateRow(
  values: RawImportRow,
  geocode: Geocode = geocodeLocation,
  { trustCoordinates }: LocateOptions = {},
): Promise<LocateResult> {
  const scope = { region: values.state, countryCode: values.country ?? '' }
  const city = values.city ?? ''
  const townOf = () => geocode({ kind: 'place', city, ...scope })
  const noTown = `the city "${city}" could not be found — check the city and country`

  // An online class is placed by its town alone, which is the answer itself. It
  // carries no address, so a missed town is a missed city.
  if (values.eventType === 'online') return settle(await townOf(), noTown)

  // `checkRowFields` has refused a half pair or a malformed number.
  const { latitude, longitude } = values
  if (trustCoordinates && latitude && longitude) {
    // ⚠ The town is still looked up: it is what files the class under a city
    // region. Only the point is the file's, stored as a hand-entered location.
    const town = await townOf()
    if (town.status !== 'found') return settle(town, noTown)
    const point = { latitude: Number(latitude), longitude: Number(longitude) }
    // Range and format pass a swapped pair or a dropped minus sign, which would
    // publish the class in another country under the right city.
    const km = distanceKm(point, town.location)
    if (km > MAX_FILE_POINT_KM) {
      return {
        ok: false,
        error: `latitude and longitude are ${Math.round(km).toLocaleString('en')} km from ${town.location.placeName ?? city} — check they are not swapped or missing a minus sign`,
      }
    }
    return { ok: true, location: { ...town.location, ...point, mapboxId: makeManualMapboxId() } }
  }

  const primary = await geocode({
    kind: 'address',
    address: values.address,
    postcode: values.postcode,
    city,
    ...scope,
  })
  if (primary.status !== 'found') return settle(primary)
  const answer = primary.location
  const postcode = values.postcode?.trim()
  if (vouches(answer, postcode)) return { ok: true, location: answer }

  const [town, fallback] = await Promise.all([
    townOf(),
    postcode ? geocode({ kind: 'postcode', postcode, ...scope }) : null,
  ])
  if (town.status !== 'found') {
    return settle(town, noTown)
  }
  const townId = town.location.placeId
  const inTown = (candidate: GeocodedLocation) => Boolean(townId) && candidate.placeId === townId

  // With no postcode to compare, the town decides. A doubtful address in the
  // right town is kept, and `addressFeatureMapboxId` stores it as approximate.
  if (!fallback) {
    if (inTown(answer)) return { ok: true, location: answer }
    return {
      ok: false,
      error: `Mapbox found this address only in ${answer.placeName ?? 'another town'}, not ${city} (${supplied(['address', answer])}) — check the address, or add the postcode`,
    }
  }

  if (fallback.status !== 'found') {
    return settle(
      fallback,
      `the address could not be found in ${city}, and neither could postcode ${postcode} (${supplied(['address', answer])}) — check the address, city and postcode`,
    )
  }
  if (inTown(fallback.location)) return { ok: true, location: fallback.location }
  return {
    ok: false,
    error: `postcode ${postcode} is in ${fallback.location.placeName ?? 'another town'}, not ${city} (${supplied(['address', answer], ['postcode', fallback.location])}) — check the city and postcode`,
  }
}

type Point = { latitude: number; longitude: number }

/**
 * Great-circle distance by the haversine formula. shortcut: hand-rolled for its
 * one caller; reach for `@turf/distance` if a second geodesic need appears.
 */
function distanceKm(a: Point, b: Point): number {
  const rad = (deg: number) => (deg * Math.PI) / 180
  const h =
    Math.sin(rad(b.latitude - a.latitude) / 2) ** 2 +
    Math.cos(rad(a.latitude)) *
      Math.cos(rad(b.latitude)) *
      Math.sin(rad(b.longitude - a.longitude) / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

/**
 * Whether an answer is the row's own place on its own word: an address v6
 * graded and does not doubt, or any answer in the row's own postcode.
 *
 * ⚠ **A town answer to a row with a postcode does not vouch**, on purpose: the
 * postcode pins the class closer than the town centre does.
 */
export function vouches(answer: GeocodedLocation, postcode: string | undefined): boolean {
  if (answer.matchCode) return !isDoubtfulAddress(answer.matchCode)
  if (!postcode || answer.postcode === null) return false
  const bare = (code: string) => code.replace(/[\s-]/g, '').toUpperCase()
  return bare(answer.postcode) === bare(postcode)
}

/** A lookup's outcome as the row reads it, throwing for the two that are not about the row. */
function settle(
  outcome: GeocodeOutcome,
  missed = 'the address could not be found — check the address, city and country',
): LocateResult {
  switch (outcome.status) {
    case 'found':
      return { ok: true, location: outcome.location }
    case 'unconfigured':
      throw new APIError('Address lookup is not configured on this server. Ask an admin.', 500)
    case 'unavailable':
      throw new APIError('The address lookup service did not answer. Try again later.', 503)
    case 'refused':
      return { ok: false, error: refusalMessage(outcome.httpStatus, outcome.message) }
    case 'missed':
      return { ok: false, error: missed }
  }
}

export function refusalMessage(httpStatus: number, message: null | string): string {
  const tooLong = message ? TOO_LONG_RE.exec(message) : null
  if (tooLong) {
    return `the address is too long to look up: Mapbox counts ${tooLong[1]} words across address, postcode, city and state, and takes ${tooLong[2]} — keep the address to the street and area, and move the venue name and landmarks to venueName or description`
  }
  return `Mapbox could not look up this location (HTTP ${httpStatus}) — simplify the address and city`
}

/**
 * What Mapbox answered, quoted for the volunteer: only Mapbox's own line shows
 * whether Mapbox or the row is wrong — a neighbouring taluk's postcode, or a
 * street of the same name 550 km off.
 */
function supplied(...answers: [string, GeocodedLocation][]): string {
  const quoted = answers.map(([lookup, { fullAddress, placeName }]) => {
    const line = fullAddress ?? placeName ?? 'no address'
    return `${lookup} "${line.length > 90 ? `${line.slice(0, 87)}…` : line}"`
  })
  return `Mapbox gave ${quoted.join(', ')}`
}
