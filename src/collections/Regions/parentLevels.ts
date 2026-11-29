import type { Region } from '@/payload-types'

type RegionLevel = Region['level']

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
 * imports, so a constant kept there would be a cycle.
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
