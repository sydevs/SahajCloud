import type { CollectionBeforeChangeHook } from 'payload'

import { ValidationError } from 'payload'

import type { Region } from '@/payload-types'

/** A Mapbox place id, the only kind the admin's country picker stores (base64 of `urn:mbxplc:…`). */
const isGeocoded = (mapboxId: unknown): boolean =>
  typeof mapboxId === 'string' &&
  Buffer.from(mapboxId, 'base64url').toString('utf8').startsWith('urn:mbxplc:')

/**
 * Refuses a geocoded country with no `isoCode`. The atlas names, flags and outlines a country by
 * its code alone (sydevs/SahajAtlasWeb#644), and finds none of its classes without one.
 *
 * ⚠ **Runs after `fillRegionPoint`**, so a code Mapbox supplies counts. A country saved while
 * Mapbox is down, with no code typed, is refused rather than stored codeless.
 *
 * A hand-entered or made-up location id is exempt: production allows neither for a country, and
 * fixtures and tests use them for countries no code names.
 */
export const requireCountryIsoCode: CollectionBeforeChangeHook<Region> = ({
  data,
  originalDoc,
  req,
}) => {
  const level = data.level ?? originalDoc?.level
  const mapboxId = data.mapboxId ?? originalDoc?.mapboxId
  const isoCode = data.isoCode === undefined ? originalDoc?.isoCode : data.isoCode
  if (level !== 'country' || isoCode || !isGeocoded(mapboxId)) return data

  throw new ValidationError(
    {
      collection: 'regions',
      errors: [
        {
          path: 'isoCode',
          message:
            'A country needs its two-letter ISO code, such as IN for India. Pick the location again to fill it in, or type it.',
        },
      ],
    },
    req.t,
  )
}
