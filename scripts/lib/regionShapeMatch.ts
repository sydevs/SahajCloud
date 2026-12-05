/**
 * Which Natural Earth features make up a region's shape. Pure: no I/O, no geometry, so the
 * matching can be tested offline against a dump of the region tree (`import-region-shapes.ts`
 * holds the I/O, `regionShapeGeometry.ts` the geometry).
 */

/** The slice of a Natural Earth feature the matcher reads; its geometry is never touched here. */
export interface NeFeature {
  properties: Record<string, unknown>
}

export interface ShapeSubject {
  /** The country's slug when this is a state, or its own when it is a country. */
  countrySlug: string
  /** A state's ISO 3166-2 code; null where no code names it. */
  isoCode: string | null
  level: 'country' | 'region'
  slug: string
}

/** `uncoded`: a state with no ISO code, which is left without a shape on purpose. */
export type MatchKind = 'iso' | 'uncoded' | 'none'

export interface ShapeMatch<F extends NeFeature = NeFeature> {
  kind: MatchKind
  /** What matched, for the dry-run table. */
  detail: string
  features: F[]
}

// Trimmed: some of NE's French `region_cod` values carry a trailing tab.
const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

const summary = (features: NeFeature[]): string => {
  const names = features.map((f) => str(f.properties.name_en) || str(f.properties.NAME))
  return names.length > 4
    ? `${names.slice(0, 4).join(', ')} +${names.length - 4}`
    : names.join(', ')
}

const found = <F extends NeFeature>(code: string, features: F[], none: string): ShapeMatch<F> =>
  features.length > 0
    ? { kind: 'iso', detail: `${code} ${summary(features)}`, features }
    : { kind: 'none', detail: none, features: [] }

/**
 * A country's Natural Earth outline, by ISO alpha-2 — which is what a country's slug is (#556).
 * `ISO_A2_EH` first, because `ISO_A2` is -99 for France and Norway. Where it also names a
 * dependency (Australia's Ashmore and Cartier Islands), the feature whose own `ISO_A2` agrees
 * is the country.
 */
export function matchCountry<F extends NeFeature>(slug: string, admin0: F[]): ShapeMatch<F> {
  const code = slug.toUpperCase()
  const named = admin0.filter((f) => str(f.properties.ISO_A2_EH) === code)
  const own = named.filter((f) => str(f.properties.ISO_A2) === code)
  const hit =
    own.length > 0
      ? own
      : named.length > 0
        ? named
        : admin0.filter((f) => str(f.properties.ISO_A2) === code)
  return found(code, hit, `no admin-0 for ${code}`)
}

/**
 * A state's admin-1 features, by its ISO 3166-2 code: the one feature that code names, or every
 * feature NE groups under it (`region_cod`), as France's and Italy's regions are its departments
 * and provinces.
 */
export function matchState<F extends NeFeature>(
  isoCode: string | null,
  admin1: F[],
): ShapeMatch<F> {
  if (!isoCode) return { kind: 'uncoded', detail: 'no ISO code', features: [] }
  const hit = admin1.filter(
    (f) => str(f.properties.iso_3166_2) === isoCode || str(f.properties.region_cod) === isoCode,
  )
  return found(isoCode, hit, `no admin-1 for ${isoCode}`)
}

/** A region row as the Local API gives it. */
export interface RegionRow {
  id: number
  isoCode?: string | null
  level: string
  parent?: number | { id: number } | null
  slug?: string | null
}

export interface RegionSubject extends ShapeSubject {
  id: number
}

/** The countries and states in `rows`, each with the slug of the country it sits in. */
export function subjectsFromRegions(rows: RegionRow[]): RegionSubject[] {
  const byId = new Map(rows.map((row) => [row.id, row]))
  const subjects: RegionSubject[] = []
  for (const row of rows) {
    if (row.level !== 'country' && row.level !== 'region') continue
    const parentId = typeof row.parent === 'object' ? row.parent?.id : row.parent
    const country = row.level === 'country' ? row : parentId ? byId.get(parentId) : undefined
    if (!country?.slug || !row.slug) continue
    subjects.push({
      id: row.id,
      level: row.level,
      slug: row.slug,
      countrySlug: country.slug,
      isoCode: row.isoCode ?? null,
    })
  }
  return subjects
}
