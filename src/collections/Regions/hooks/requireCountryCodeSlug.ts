import type { FieldHook } from 'payload'

import { ValidationError } from 'payload'

/**
 * A Mapbox place id as the admin picker stores one: base64 of `urn:mbxplc:…`.
 *
 * ⚠ **Not the same set as `!isManualMapboxId`.** Test and fixture rows carry
 * made-up ids (`rd.countryA`) that are neither, so this decides the scope.
 */
const isGeocoded = (value: unknown): boolean => {
  if (typeof value !== 'string') return false
  try {
    return atob(value.replace(/-/g, '+').replace(/_/g, '/')).startsWith('urn:mbxplc:')
  } catch {
    return false
  }
}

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
 * ⚠ **Only a geocoded country is held to it.** Every production country is
 * one, while the fixture's and the test suite's throwaway countries would
 * collide in a two-letter namespace.
 *
 * ⚠ **Two lowercase letters is the whole test, matching the consumer's own
 * (`isoCountryCode`, SahajAtlasWeb `src/lib/shape/country.ts`).** Checking the
 * code against this project's country list refuses `sj` and any other real code
 * `country-region-data` omits.
 * shortcut: a hand-typed two-letter non-code is stored, upgrade when the project
 * gains an ISO-authoritative country set.
 */
export const requireCountryCodeSlug: FieldHook = ({ data, req }) => {
  const { level, mapboxId, slug } = data ?? {}
  if (level !== 'country' || !isGeocoded(mapboxId)) return undefined
  if (typeof slug === 'string' && /^[a-z]{2}$/.test(slug)) return undefined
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
