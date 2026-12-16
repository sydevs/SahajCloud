import type { Region } from '@/payload-types'

type RegionLevel = Region['level']

/**
 * The four geo levels of the Atlas region tree. Country, Region, and City
 * form the administrative hierarchy. `venue` is a shared venue: a place
 * referenced by more than one event. A single-use venue is folded into the
 * event's own address instead.
 */
export const REGION_LEVEL_OPTIONS = [
  { label: 'Country', value: 'country' },
  { label: 'Region', value: 'region' },
  { label: 'City', value: 'city' },
  { label: 'Venue', value: 'venue' },
] as const

/**
 * Which levels may be a node's direct parent, and the single source of truth
 * for it. A node nests exactly one level up, except a City. A City may sit
 * under a Region, or directly under a Country, skipping the optional Region. A
 * Country is the tree root, so it has no entry at all, which is what
 * `levelTakesParent` reads.
 *
 * ⚠ **Keyed on the generated level union, not `string`.** A renamed level then
 * fails typecheck here rather than leaving a dead key that still compiles —
 * the drift `center` → `venue` cost once (#605).
 *
 * It sits in its own module because one consumer is a hook `Regions.ts`
 * imports, so a constant kept there would be a cycle — and because a client
 * component reaching the collection config for the level vocabulary would drag
 * that config, its hooks and `serverEnv` into the browser bundle.
 */
export const ALLOWED_PARENT_LEVELS: Partial<Record<RegionLevel, RegionLevel[]>> = {
  region: ['country'],
  city: ['country', 'region'],
  venue: ['city'],
}

/**
 * Whether a node at this level takes a parent. Only a Country does not.
 *
 * ⚠ `Object.hasOwn`, not `in`, which walks the prototype chain and would
 * answer `true` for a level named `toString` or `constructor`.
 */
export const levelTakesParent = (level: unknown): level is RegionLevel =>
  typeof level === 'string' && Object.hasOwn(ALLOWED_PARENT_LEVELS, level)

/** Whether a node at `parentLevel` may directly hold one at `childLevel`. */
export const canParent = (parentLevel: unknown, childLevel: RegionLevel): boolean =>
  ALLOWED_PARENT_LEVELS[childLevel]?.some((level) => level === parentLevel) ?? false

/** The levels listed as one tree in the Regions & Cities tab. */
export const AREA_LEVELS: RegionLevel[] = ['region', 'city']
