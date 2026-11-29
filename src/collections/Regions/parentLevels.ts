/**
 * Which levels may be a node's direct parent. A node nests exactly one level
 * up, except a City. A City may sit under a Region, or directly under a
 * Country, skipping the optional Region. A Country is the tree root, with no
 * parent. This is the single source of truth for the `parent` picker
 * (filterOptions), the reverse per-level children tabs (childLevelVisible),
 * and the guard that refuses a parentless node (`requireParent`).
 *
 * It sits in its own module because that guard is a hook `Regions.ts` imports,
 * so a constant kept there would be a cycle.
 */
export const ALLOWED_PARENT_LEVELS: Record<string, string[]> = {
  region: ['country'],
  city: ['country', 'region'],
  venue: ['city'],
}

/** Whether a node at this level takes a parent. Only a Country does not. */
export const levelTakesParent = (level: unknown): boolean =>
  typeof level === 'string' && level in ALLOWED_PARENT_LEVELS
