/**
 * One Mapbox Geocoding v6 feature, as the two readers of a v6 answer see it:
 * the server-side forward geocoder (`geocoder.ts`) and the admin location
 * picker (`@/components/admin/AddressSearchField/pickedPlace`).
 *
 * ⚠ **Three things stop the library's own `GeocodingFeature` standing in
 * here.** `@mapbox/search-js-core`, which declares it, is not a dependency of
 * this repo — only `@mapbox/search-js-react` is, and it re-exports none of the
 * geocoding types. Its `GeocodingFeatureContextComponent` declares neither
 * `region_code`/`region_code_full` nor `country_code`, which the picker reads
 * to fill the address siblings, though Mapbox's reference documents all three.
 * And every field it declares is required, which holds for a body its own
 * client parsed and not for the one the server reader is handed.
 *
 * The picker's mount is what keeps the two compatible: the library types
 * `onRetrieve` as `(feature: GeocodingFeature) => void`, so a shape this type
 * stops accepting fails to compile there.
 */

import type { RegionBbox } from '@/payload-types'

/** One layer of a feature's parent hierarchy. */
export interface MapboxContextLayer {
  /**
   * ⚠ **A context layer's id arrives under one of two keys.**
   * `@mapbox/search-js-core` spells it `id` in its Search Box types
   * (`dist/searchbox/types.d.ts`, `ContextEntry`) and `mapbox_id` in its
   * Geocoding ones. Reading both is the only way to be right either way, and
   * `contextLayerId` is where that choice lives.
   */
  id?: string
  mapbox_id?: string
  name?: string
  /** `region` only: the ISO 3166-2 code, bare and country-prefixed. */
  region_code?: string
  region_code_full?: string
  /** `country` only: the ISO 3166-1 alpha-2 code. */
  country_code?: string
  /**
   * The layer's name in each language a request asked for after its first,
   * keyed by that language. Only a town, state or country layer carries one.
   */
  translations?: Record<string, { language?: string; name?: string }>
}

/**
 * How v6 graded each field of an `address` answer against the query. Every
 * coarser answer — a street, a postcode, a town — carries none.
 */
export interface MapboxMatchCode {
  /** `matched`, `unmatched` or `not_applicable`, as each field below. */
  place?: string
  postcode?: string
  /** `exact`, `high`, `medium` or `low`. */
  confidence?: string
}

export interface MapboxFeature {
  geometry?: { coordinates?: number[] }
  properties?: {
    mapbox_id?: string
    name?: string
    /** The whole answer in one line, e.g. `Old No., Bengaluru, 560040, India`. */
    full_address?: string
    /** `address`, `street`, `postcode`, `place`, `locality`… */
    feature_type?: string
    /**
     * `[west, south, east, north]`. A place, state or country carries one; an address does not.
     * `unknown` because search-js's own feature types it as a bounds object, which v6 never sends.
     */
    bbox?: unknown
    match_code?: MapboxMatchCode
    context?: {
      address?: MapboxContextLayer
      street?: MapboxContextLayer
      postcode?: MapboxContextLayer
      place?: MapboxContextLayer
      locality?: MapboxContextLayer
      region?: MapboxContextLayer
      country?: MapboxContextLayer
    }
  }
}

/**
 * A country's or state's own ISO code — alpha-2 (`IN`) or ISO 3166-2 (`IN-MH`) — or undefined
 * for any other feature. v6 lists a feature in its own context, so the code sits on that layer;
 * a city carries its state's and country's codes there too, which are not its own.
 */
export function ownIsoCode(feature: MapboxFeature): string | undefined {
  const properties = feature.properties
  if (properties?.feature_type === 'country') return properties.context?.country?.country_code
  if (properties?.feature_type === 'region') return properties.context?.region?.region_code_full
  return undefined
}

/** A feature's own extent, or null where Mapbox gives none or a malformed one. */
export function bboxOf(feature: MapboxFeature): RegionBbox {
  const box = feature.properties?.bbox
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) return null
  const [west, south, east, north] = box
  return south <= north ? [west, south, east, north] : null
}
