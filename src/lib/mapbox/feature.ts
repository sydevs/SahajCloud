/**
 * One Mapbox Geocoding v6 feature, parsed rather than asserted. Both readers —
 * the server-side geocoder (`geocoder.ts`) and
 * `@/components/admin/AddressSearchField/pickedPlace` — take an answer through
 * `mapboxFeatureSchema`, so a key v6 stops sending fails the lookup instead of
 * reaching a stored column as `undefined`.
 *
 * ⚠ **The library's own `GeocodingFeature` cannot stand in here.** It is a type,
 * so it checks nothing at run time; its declaring package `@mapbox/search-js-core`
 * is not a dependency, and its context layer omits `region_code` and `country_code`.
 */

import { z } from 'zod'

import type { RegionBbox } from '@/payload-types'

/**
 * A value v6 may leave out, which it spells as a missing key or as `null`.
 *
 * ⚠ **A bare `.optional()` would refuse the `null`**, failing the whole feature over
 * one absent field — and GeoJSON spells an unlocated feature `"geometry": null`. The
 * trailing `.optional()` is what keeps the key optional in the inferred type.
 */
const absent = <T extends z.ZodType>(schema: T) =>
  schema
    .nullish()
    .transform((value) => value ?? undefined)
    .optional()

/** One layer of a feature's parent hierarchy. */
const contextLayerSchema = z.looseObject({
  /**
   * ⚠ **A context layer's id arrives under one of two keys.** `@mapbox/search-js-core`
   * spells it `id` in its Search Box types (`dist/searchbox/types.d.ts`, `ContextEntry`)
   * and `mapbox_id` in its Geocoding ones, so `contextLayerId` reads both.
   */
  id: absent(z.string()),
  mapbox_id: absent(z.string()),
  name: absent(z.string()),
  /** `region` only: the ISO 3166-2 code, bare and country-prefixed. */
  region_code: absent(z.string()),
  region_code_full: absent(z.string()),
  /** `country` only: the ISO 3166-1 alpha-2 code. */
  country_code: absent(z.string()),
  /**
   * The layer's name in each language a request asked for after its first,
   * keyed by that language. Only a town, state or country layer carries one.
   *
   * ⚠ **`.catch` drops one malformed entry rather than the whole answer.** A name
   * in one language is the only thing lost, and both readers already spell
   * `entry?.name`; refusing the feature would instead fail every geocode the
   * system makes — a volunteer's whole upload, and the monthly sync — until a deploy.
   */
  translations: absent(
    z.record(z.string(), absent(z.looseObject({ name: absent(z.string()) })).catch(undefined)),
  ),
})

/**
 * How v6 graded each field of an `address` answer against the query. Every
 * coarser answer — a street, a postcode, a town — carries none.
 */
const matchCodeSchema = z.looseObject({
  /** `matched`, `unmatched` or `not_applicable`, as each field below. */
  place: absent(z.string()),
  postcode: absent(z.string()),
  /** `exact`, `high`, `medium` or `low`. */
  confidence: absent(z.string()),
})

/**
 * ⚠ **`properties` is the only key required, and every key under it is optional.**
 * v6 leaves most of them out by design — a street answer carries no postcode layer,
 * a town answer no point — so requiring one would turn an answer Mapbox meant into
 * a failed lookup.
 */
export const mapboxFeatureSchema = z.looseObject({
  geometry: absent(
    // `[longitude, latitude]`. A pair shorter than two is what this schema exists to
    // refuse: `locationOf` writes the second element straight into a stored latitude.
    z.looseObject({ coordinates: absent(z.tuple([z.number(), z.number()]).rest(z.number())) }),
  ),
  properties: z.looseObject({
    mapbox_id: absent(z.string()),
    name: absent(z.string()),
    /** The whole answer in one line, e.g. `Old No., Bengaluru, 560040, India`. */
    full_address: absent(z.string()),
    /** `address`, `street`, `postcode`, `place`, `locality`… */
    feature_type: absent(z.string()),
    /**
     * `[west, south, east, north]`. A place, state or country carries one; an address does not.
     * ⚠ **`.catch` keeps a malformed box out of the lookup's way.** v6 has answered with a
     * three-item and an inverted box, and a region saves without a box far better than a
     * class fails to geocode over one.
     */
    bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullish().catch(undefined),
    match_code: absent(matchCodeSchema),
    /**
     * Keyed by layer name — `address`, `street`, `postcode`, `place`, `locality`,
     * `region`, `country`, and whatever v6 adds next. A record, not a list of keys,
     * because `ownNames` indexes it by the feature's own `feature_type`.
     */
    context: absent(z.record(z.string(), absent(contextLayerSchema))),
  }),
})

export type MapboxContextLayer = z.infer<typeof contextLayerSchema>
export type MapboxMatchCode = z.infer<typeof matchCodeSchema>
export type MapboxFeature = z.infer<typeof mapboxFeatureSchema>

/**
 * A country's or state's own ISO code — alpha-2 (`IN`) or ISO 3166-2 (`IN-MH`) — or undefined
 * for any other feature. v6 lists a feature in its own context, so the code sits on that layer;
 * a city carries its state's and country's codes there too, which are not its own.
 */
export function ownIsoCode(feature: MapboxFeature): string | undefined {
  const properties = feature.properties
  if (properties.feature_type === 'country') return properties.context?.country?.country_code
  if (properties.feature_type === 'region') return properties.context?.region?.region_code_full
  return undefined
}

/**
 * A place's own name in each language asked. v6 lists a feature in its own context, so its
 * `translations` sit on the layer of its own `feature_type`.
 */
export function ownNames(feature: MapboxFeature | null): Record<string, string> {
  const properties = feature?.properties
  const own = properties?.feature_type ? properties.context?.[properties.feature_type] : undefined
  const names: Record<string, string> = {}
  for (const [language, translation] of Object.entries(own?.translations ?? {})) {
    if (translation?.name?.trim()) names[language] = translation.name.trim()
  }
  const english = properties?.name?.trim()
  if (english) names.en = english
  return names
}

/** A feature's own extent, or null where Mapbox gives none or a malformed one. */
export function bboxOf(feature: MapboxFeature): RegionBbox {
  const box = feature.properties.bbox
  if (!box) return null
  return box[1] <= box[3] ? box : null
}
