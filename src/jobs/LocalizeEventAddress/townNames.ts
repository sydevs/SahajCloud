import type { PayloadRequest } from 'payload'

import { distanceKm, type Point } from '@/lib/geography/distance'
import { geocodeLocation } from '@/lib/mapbox/geocoder'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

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
 * (`geocodeLocation`), and kept only near the class's own pin. The lookup is memoized on the
 * town, since classes share towns, and the pin is judged per class. Throws only where Mapbox
 * did not answer, so the job retries.
 */
export async function townNamesNear(
  req: PayloadRequest,
  args: { city: string; state?: string | null; countryCode?: string | null; point: Point },
): Promise<Record<string, string> | null> {
  const { city, state, countryCode } = args
  if (!countryCode) return null
  const town = await memoizeOnRequest(
    req,
    `town:${city}|${state ?? ''}|${countryCode}`,
    async () => {
      const answer = await geocodeLocation({ kind: 'place', city, region: state, countryCode })
      // Thrown inside the memo, which evicts a failed load, so the next class asks again.
      if (answer.status === 'unavailable') throw new Error(`Mapbox did not answer for ${city}.`)
      return answer
    },
  )
  if (town.status !== 'found' || distanceKm(args.point, town.location) > MAX_TOWN_KM) return null
  return town.location.names
}
