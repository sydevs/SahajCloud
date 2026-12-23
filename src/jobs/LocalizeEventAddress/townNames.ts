import { distanceKm, type Point } from '@/lib/geography/distance'
import { geocodeLocation, lookupMapboxPlace } from '@/lib/mapbox/geocoder'

/**
 * How far a town's own point may lie from the class it names. A namesake in the same state is
 * further off than this; the edge of the largest town a class names is not.
 */
const MAX_TOWN_KM = 50

/**
 * A hand-typed town's name in every language Mapbox has one for, keyed by ISO 639-1, or null
 * where it cannot be named with confidence.
 *
 * The typed town is looked up by name in its state, which keeps only an answer naming it
 * (`geocodeLocation`), and kept only near the class's own pin. Throws only where Mapbox did not
 * answer, so the job retries.
 */
export async function townNamesNear(args: {
  city: string
  state?: string | null
  countryCode?: string | null
  point: Point
}): Promise<Record<string, string> | null> {
  if (!args.countryCode) return null
  const town = await geocodeLocation({
    kind: 'place',
    city: args.city,
    region: args.state,
    countryCode: args.countryCode,
  })
  if (town.status === 'unavailable') throw new Error(`Mapbox did not answer for ${args.city}.`)
  if (town.status !== 'found' || !town.location.placeId) return null
  if (distanceKm(args.point, town.location) > MAX_TOWN_KM) return null

  const place = await lookupMapboxPlace(town.location.placeId)
  if (place.status === 'unavailable') throw new Error(`Mapbox did not answer for ${args.city}.`)
  return place.status === 'found' ? place.names : null
}
