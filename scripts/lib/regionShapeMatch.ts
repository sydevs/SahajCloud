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
  level: 'country' | 'region'
  name: string
  slug: string
}

export type MatchKind = 'iso' | 'name' | 'group' | 'alias' | 'recipe' | 'none'

export interface ShapeMatch<F extends NeFeature = NeFeature> {
  kind: MatchKind
  /** What matched, for the dry-run table: the NE names, group or recipe note. */
  detail: string
  features: F[]
}

/** Lower-cased letters only, so `Côte d'Azur`, `Cote-d-Azur` and `Москва` all compare by their letters. */
export const normalise = (value: unknown): string =>
  typeof value === 'string'
    ? value
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^\p{L}]/gu, '')
    : ''

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

/** A Natural Earth country code, `ISO_A2_EH` first because `ISO_A2` is -99 for France and Norway. */
const countryCodeOf = (slug: string): string => slug.toUpperCase()

/** Fields tried one at a time, in order: the first with a hit decides, so a precise field is never outvoted. */
const PRIMARY_NAME_FIELDS = ['name', 'name_en', 'name_local', 'gn_name', 'woe_name'] as const
/** Grouping fields, tried after the names and before the aliases. */
const GROUP_FIELDS = ['region', 'region_cod', 'geonunit'] as const

const namesIn = (properties: Record<string, unknown>, field: string): string[] =>
  str(properties[field]).split('|')

/** Every `name_xx` column NE ships for a language (`name_de`, `name_ru`, …). */
const localizedNameFields = (properties: Record<string, unknown>): string[] =>
  Object.keys(properties).filter((key) => /^name_[a-z]{2,3}$/.test(key) && key !== 'name_en')

/** A region's own name, plus each side of a `/` (`Trentino-Alto Adige/Südtirol`). */
export const nameCandidates = (name: string): string[] => {
  const parts = name.split('/').map(normalise)
  return [...new Set([normalise(name), ...parts])].filter(Boolean)
}

/**
 * One piece of a recipe: a feature belongs when every key given equals its field, after
 * normalising. `iso` reads `iso_a2`. `adm0` instead takes a whole Natural Earth country.
 */
export type RecipeSelector =
  | { adm0: string }
  | {
      iso: string
      name?: string
      region?: string
      region_cod?: string
      geonunit?: string
    }

/**
 * Places that are a composition, or that Natural Earth names in a way no name field reaches.
 * Keyed `<country slug>/<region slug>`.
 */
export const RECIPES: Record<string, { note: string; from: RecipeSelector[] }> = {
  'bg/софия-столица': {
    note: 'Sofia City is the province NE calls Grad Sofiya',
    from: [{ iso: 'BG', name: 'Grad Sofiya' }],
  },
  'ar/autonomous-city-of-buenos-aires': {
    note: 'NE: Ciudad de Buenos Aires, not the province',
    from: [{ iso: 'AR', name: 'Ciudad de Buenos Aires' }],
  },
  'fr/french-polynesia': {
    note: 'its own country in NE (PYF), a region of France here',
    from: [{ adm0: 'PF' }],
  },
  'fr/occitania': { note: 'NE says Occitanie', from: [{ iso: 'FR', region_cod: 'FR-OCC' }] },
  'fr/normandy': { note: 'NE says Normandie', from: [{ iso: 'FR', region_cod: 'FR-NOR' }] },
  'it/sardinia': { note: 'NE says Sardegna', from: [{ iso: 'IT', region: 'Sardegna' }] },
  // England's nine ITL1 areas, grouped as the site groups them. Greater London is in none of
  // them: no GB region here is named for it.
  'gb/east': { note: 'England: East', from: [{ iso: 'GB', geonunit: 'England', region: 'East' }] },
  'gb/midlands': {
    note: 'England: East Midlands + West Midlands',
    from: [
      { iso: 'GB', geonunit: 'England', region: 'East Midlands' },
      { iso: 'GB', geonunit: 'England', region: 'West Midlands' },
    ],
  },
  'gb/south-west': {
    note: 'England: South West',
    from: [{ iso: 'GB', geonunit: 'England', region: 'South West' }],
  },
  'gb/south-east': {
    note: 'England: South East',
    from: [{ iso: 'GB', geonunit: 'England', region: 'South East' }],
  },
  'gb/north-of-england': {
    note: 'England: North East + North West + Yorkshire and the Humber',
    from: [
      { iso: 'GB', geonunit: 'England', region: 'North East' },
      { iso: 'GB', geonunit: 'England', region: 'North West' },
      { iso: 'GB', geonunit: 'England', region: 'Yorkshire and the Humber' },
    ],
  },
  'gb/scotland': { note: 'all of Scotland', from: [{ iso: 'GB', geonunit: 'Scotland' }] },
  'gb/wales': { note: 'all of Wales', from: [{ iso: 'GB', geonunit: 'Wales' }] },
  'gb/northern-ireland': {
    note: 'all of Northern Ireland',
    from: [{ iso: 'GB', geonunit: 'Northern Ireland' }],
  },
}

const matchesSelector = (
  properties: Record<string, unknown>,
  selector: RecipeSelector,
): boolean => {
  if ('adm0' in selector) return false
  if (str(properties.iso_a2) !== selector.iso) return false
  return (['name', 'region', 'region_cod', 'geonunit'] as const).every(
    (key) => selector[key] === undefined || normalise(properties[key]) === normalise(selector[key]),
  )
}

const dedupe = <T>(items: T[]): T[] => [...new Set(items)]

const featureName = (feature: NeFeature): string =>
  str(feature.properties.name_en) || str(feature.properties.name) || str(feature.properties.NAME)

const summary = (features: NeFeature[]): string => {
  const names = features.map(featureName)
  return names.length > 4
    ? `${names.slice(0, 4).join(', ')} +${names.length - 4}`
    : names.join(', ')
}

/**
 * A country's Natural Earth outline, by ISO alpha-2 (the country's slug). `ISO_A2_EH` first,
 * because `ISO_A2` is -99 for France and Norway. Where it also names a dependency (Australia's
 * Ashmore and Cartier Islands), the feature whose own `ISO_A2` agrees is the country.
 */
export function matchCountry<F extends NeFeature>(slug: string, admin0: F[]): ShapeMatch<F> {
  const code = countryCodeOf(slug)
  const named = admin0.filter((f) => str(f.properties.ISO_A2_EH) === code)
  const own = named.filter((f) => str(f.properties.ISO_A2) === code)
  const hit =
    own.length > 0
      ? own
      : named.length > 0
        ? named
        : admin0.filter((f) => str(f.properties.ISO_A2) === code)
  return hit.length > 0
    ? { kind: 'iso', detail: `${code} ${summary(hit)}`, features: hit }
    : { kind: 'none', detail: `no admin-0 for ${code}`, features: [] }
}

/** A state's features among Natural Earth's admin-1, scoped to its own country. */
export function matchRegion<F extends NeFeature>(
  subject: ShapeSubject,
  admin0: F[],
  admin1: F[],
): ShapeMatch<F> {
  const code = countryCodeOf(subject.countrySlug)
  const recipe = RECIPES[`${subject.countrySlug}/${subject.slug}`]
  if (recipe) {
    const features = dedupe(
      recipe.from.flatMap((selector) =>
        'adm0' in selector
          ? admin0.filter((f) => str(f.properties.ISO_A2_EH) === selector.adm0)
          : admin1.filter((f) => matchesSelector(f.properties, selector)),
      ),
    )
    return features.length > 0
      ? { kind: 'recipe', detail: `${recipe.note}: ${summary(features)}`, features }
      : { kind: 'none', detail: `recipe found nothing: ${recipe.note}`, features: [] }
  }

  const wanted = nameCandidates(subject.name)
  const inCountry = admin1.filter((f) => str(f.properties.iso_a2) === code)
  const where = (fields: readonly string[], aliases: boolean) =>
    inCountry.filter((f) =>
      fields.some((field) =>
        (aliases ? namesIn(f.properties, field) : [str(f.properties[field])]).some((value) =>
          wanted.includes(normalise(value)),
        ),
      ),
    )

  for (const field of PRIMARY_NAME_FIELDS) {
    const features = where([field], false)
    if (features.length > 0) {
      return { kind: 'name', detail: `${field}: ${summary(features)}`, features }
    }
  }
  for (const field of GROUP_FIELDS) {
    const features = where([field], false)
    if (features.length > 0) {
      return { kind: 'group', detail: `${field}: ${summary(features)}`, features }
    }
  }
  const alias = where(['name_alt'], true)
  if (alias.length > 0)
    return { kind: 'alias', detail: `name_alt: ${summary(alias)}`, features: alias }
  const localized = dedupe(
    inCountry.filter((f) =>
      localizedNameFields(f.properties).some((field) =>
        wanted.includes(normalise(f.properties[field])),
      ),
    ),
  )
  if (localized.length > 0) {
    return { kind: 'alias', detail: `name_xx: ${summary(localized)}`, features: localized }
  }
  return { kind: 'none', detail: 'no name, group or recipe matched', features: [] }
}

/** A region row as either source gives it: the Local API, or the REST dump (a parent may be an id or a document). */
export interface RegionRow {
  id: number
  level: string
  name?: string | null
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
      name: row.name ?? '',
      slug: row.slug,
      countrySlug: country.slug,
    })
  }
  return subjects
}
