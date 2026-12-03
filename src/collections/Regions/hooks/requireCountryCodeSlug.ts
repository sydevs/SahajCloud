import type { FieldHook } from 'payload'

import { ValidationError } from 'payload'

import { isCountryCode } from '@/lib/geography'
import { isMapboxPlaceId } from '@/lib/mapbox/manualLocation'

/**
 * Refuses a geocoded country whose slug is not its lowercase ISO 3166-1 alpha-2
 * code. Sahaj Atlas reads a country's code from its slug (`countryCodeOf` in
 * SahajAtlasWeb `src/config/api/fetch.ts`) for its flag and localized name.
 *
 * ⚠ **Runs on the `generateSlug` checkbox's `beforeChange` chain, after Payload's
 * generator**, so it judges the slug that gets stored. A collection `beforeChange`
 * hook runs before field hooks, and would pass an `in` the generator then
 * rewrites to `india`.
 *
 * ⚠ **Only a country with a real Mapbox place id is held to it.** Every
 * production country has one, while the fixture's and the test suite's
 * throwaway countries do not, and would collide in a two-letter namespace.
 */
export const requireCountryCodeSlug: FieldHook = ({ data, req }) => {
  const { level, mapboxId, slug } = data ?? {}
  if (level !== 'country' || !isMapboxPlaceId(mapboxId)) return undefined
  if (typeof slug === 'string' && /^[a-z]{2}$/.test(slug) && isCountryCode(slug)) return undefined
  throw new ValidationError(
    {
      collection: 'regions',
      errors: [
        {
          path: 'slug',
          message:
            "A country's slug must be its two-letter ISO code, such as `in` for India or `gb` for the United Kingdom. The atlas reads the country's flag and name from it.",
        },
      ],
    },
    req.t,
  )
}
