/**
 * Which Natural Earth features make up each outline `build-region-shapes.ts` writes. Pure: no
 * I/O, no geometry, so the grouping is tested offline (`regionShapeGeometry.ts` holds the
 * geometry).
 */

/** The slice of a Natural Earth feature the grouping reads; its geometry is never touched here. */
export interface NeFeature {
  properties: Record<string, unknown>
}

export interface ShapeSources<F extends NeFeature> {
  /** By ISO 3166-1 alpha-2, uppercase: what a country's slug is, uppercased (#1341). */
  countries: Map<string, F[]>
  /** By ISO 3166-2, the code a state carries in `isoCode`. */
  states: Map<string, F[]>
}

// Trimmed: some of NE's French `region_cod` values carry a trailing tab.
const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

const ALPHA_2 = /^[A-Z]{2}$/
// The same check `isoCodeProblem` makes on the field. NE's placeholders (`SY-X01~`) fail it.
const ISO_3166_2 = /^[A-Z]{2}-[A-Z0-9]{1,3}$/

const add = <F>(map: Map<string, F[]>, key: string, feature: F) => {
  const list = map.get(key)
  if (list) list.push(feature)
  else map.set(key, [feature])
}

/**
 * A country's admin-0 feature, by ISO alpha-2. `ISO_A2_EH` first, because `ISO_A2` is -99 for
 * France and Norway. Where it also names a dependency (Australia's Ashmore and Cartier Islands),
 * the feature whose own `ISO_A2` agrees is the country.
 */
function countryFeatures<F extends NeFeature>(code: string, admin0: F[]): F[] {
  const named = admin0.filter((f) => str(f.properties.ISO_A2_EH) === code)
  const own = named.filter((f) => str(f.properties.ISO_A2) === code)
  if (own.length > 0) return own
  if (named.length > 0) return named
  return admin0.filter((f) => str(f.properties.ISO_A2) === code)
}

/**
 * Every country and state NE can outline, with the features each is made of. A state is the one
 * feature its code names (`iso_3166_2`), or every feature NE groups under it (`region_cod`), as
 * France's and Italy's regions are their departments and provinces.
 */
export function groupShapeSources<F extends NeFeature>(admin0: F[], admin1: F[]): ShapeSources<F> {
  const codes = new Set(
    admin0
      .flatMap((f) => [str(f.properties.ISO_A2_EH), str(f.properties.ISO_A2)])
      .filter((code) => ALPHA_2.test(code)),
  )
  const countries = new Map([...codes].sort().map((code) => [code, countryFeatures(code, admin0)]))

  const states = new Map<string, F[]>()
  for (const feature of admin1) {
    const keys = new Set([str(feature.properties.iso_3166_2), str(feature.properties.region_cod)])
    for (const key of keys) if (ISO_3166_2.test(key)) add(states, key, feature)
  }
  return { countries, states }
}

/** The file a state's outline is kept in: its code's country, which is not always NE's `iso_a2`. */
export const countryOfStateCode = (isoCode: string): string => isoCode.slice(0, 2)
