import type { PayloadRequest } from 'payload'

import { geocodeLocation } from '@/lib/mapbox/geocoder'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

/**
 * A hand-typed town's name in every language Mapbox has one for, keyed by ISO 639-1, or null
 * where Mapbox knows no town of that name in its state.
 *
 * `geocodeLocation` keeps only an answer naming the town, and a namesake in the same state is
 * spelled as the town is in every script, so the class's own pin is not consulted. Memoized on
 * the town, since classes share towns. Throws only where Mapbox did not answer, so the job retries.
 */
export async function townNames(
  req: PayloadRequest,
  args: { city: string; state?: string | null; countryCode?: string | null },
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
  return town.status === 'found' ? town.location.names : null
}
