/**
 * What one picked Mapbox Geocoding v6 feature fills in, as plain data.
 *
 * Kept out of the field component because every export of a `'use client'`
 * module reaches a server module as a client reference, so nothing declared
 * there can be read by a spec (#893).
 */

import { getRegionOptions } from '@/lib/geography'
import { type MapboxContextLayer, mapboxFeatureSchema, ownIsoCode } from '@/lib/mapbox/feature'

/** The sibling address fields a picked feature fills, by field name. */
interface PickedAddress {
  street?: string
  city?: string
  region?: string
  country?: string
  postCode?: string
  latitude?: number
  longitude?: number
}

export interface PickedPlace {
  address: PickedAddress
  /** The place's own name, for a field that adopts it (Regions). */
  name?: string
  /** The feature's own id; absent where Mapbox returned none. */
  mapboxId?: string
  /** A picked country's or state's own ISO code (`IN`, `IN-MH`); absent for any other feature. */
  isoCode?: string
}

/**
 * Resolve the address subdivision to a code our region dropdown understands.
 * Mapbox usually returns a bare ISO 3166-2 code (`region_code`, e.g. `CA`), but
 * not for every result — hence the country-prefixed `region_code_full`
 * (`US-CA` → `CA`), then the region name matched against our own options.
 */
function resolveRegionCode(
  region: MapboxContextLayer | undefined,
  countryCode: string | undefined,
): string | undefined {
  if (!region) return undefined
  if (region.region_code) return region.region_code
  if (region.region_code_full?.includes('-')) return region.region_code_full.split('-').pop()
  if (region.name && countryCode) {
    const name = region.name.toLowerCase()
    const match = getRegionOptions(countryCode).find(
      (option) => option.label.toLowerCase() === name,
    )
    if (match) return match.value
  }
  return undefined
}

/**
 * Read a picked feature into the values the field writes, or null where Mapbox
 * answered with a shape this app does not know.
 *
 * ⚠ **The street is the `address` context layer, not a property of its own.**
 * Search Box answered with `properties.address`; v6 has no such key, and a
 * feature coarser than an `address` has no address layer either — so the
 * feature's own `name` is what stands in, which for a street or a town is that
 * street or town.
 */
export function readPickedPlace(picked: unknown): PickedPlace | null {
  // ⚠ **`unknown`, because the browser geocoder's answer is as unchecked as the
  // server's.** The library types `onRetrieve` with a `GeocodingFeature` it never
  // validates, so taking that type here would assert the shape rather than read it.
  const parsed = mapboxFeatureSchema.safeParse(picked)
  if (!parsed.success) return null

  const feature = parsed.data
  const properties = feature.properties
  const context = properties.context
  const coordinates = feature.geometry?.coordinates
  const countryCode = context?.country?.country_code
  return {
    address: {
      street: context?.address?.name ?? properties.name,
      city: context?.place?.name,
      region: resolveRegionCode(context?.region, countryCode),
      country: countryCode,
      postCode: context?.postcode?.name,
      ...(coordinates ? { longitude: coordinates[0], latitude: coordinates[1] } : {}),
    },
    name: properties.name,
    mapboxId: properties.mapbox_id,
    isoCode: ownIsoCode(feature),
  }
}
