import type { CollectionBeforeChangeHook } from 'payload'

import { ValidationError } from 'payload'

/** True for a real Mapbox place id: base64 of `urn:mbxplc:…`, as the picker stores one. */
const isMapboxPlaceId = (value: unknown): boolean =>
  typeof value === 'string' &&
  Buffer.from(value, 'base64').toString('latin1').startsWith('urn:mbxplc:')

/**
 * Refuses a geocoded country whose slug is not its lowercase ISO 3166-1 alpha-2
 * code. Sahaj Atlas reads a country's code from its slug (`countryCodeOf` in
 * SahajAtlasWeb `src/config/api/fetch.ts`) for its flag, its name in the
 * visitor's language, and putting the visitor's own country first. India went
 * live as `india` and lost all three.
 *
 * The picker fills the code when a country is picked (`populateCountrySlug`);
 * this is the guarantee behind it, since the slug otherwise defaults to the name.
 *
 * ⚠ **Only a country with a real Mapbox place id is held to it.** Every
 * production country has one — a country cannot be entered manually — while
 * the preview fixture's invented countries and the test suite's throwaway ones
 * carry `manual-…` or made-up ids, and a shared two-letter namespace would
 * make them collide on the unique slug.
 *
 * At collection `beforeChange`, after the field hooks have generated a blank
 * slug from the name, so the generated value is the one judged.
 */
export const requireCountryCodeSlug: CollectionBeforeChangeHook = ({ data, originalDoc }) => {
  const level = data.level ?? originalDoc?.level
  const mapboxId = data.mapboxId ?? originalDoc?.mapboxId
  const slug = data.slug ?? originalDoc?.slug
  if (level !== 'country' || !isMapboxPlaceId(mapboxId)) return data
  if (typeof slug === 'string' && /^[a-z]{2}$/.test(slug)) return data
  throw new ValidationError({
    collection: 'regions',
    errors: [
      {
        path: 'slug',
        message:
          "A country's slug must be its two-letter ISO code, such as `in` for India or `gb` for the United Kingdom. The atlas reads the country's flag and name from it.",
      },
    ],
  })
}
