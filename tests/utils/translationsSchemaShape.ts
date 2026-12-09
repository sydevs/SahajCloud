/**
 * Derives a `translationsSchema.json`'s own shape — how many tabs, leaf groups
 * and declared keys it holds.
 *
 * Every number here is derived from the schema the code reads, through the same
 * walker, so an assertion over one cannot disagree with what production sees.
 */

import {
  collectTranslationLeaves,
  isObjectNode,
  type LeafPropertySchema,
  type GroupSchema,
} from '@/lib/translations/catalog'

export type SchemaRoot = { properties?: Record<string, LeafPropertySchema | GroupSchema> }

interface SchemaShape {
  tabs: number
  leafGroups: number
  /** Declared string keys, plural families collapsed to the one declared name. */
  keys: number
}

/**
 * A leaf group is a node whose children are all keys: one jsonb column. A tab
 * with no sub-groups is therefore its own leaf group.
 */
function leafGroups(node: GroupSchema): number {
  const groups = Object.values(node.properties ?? {}).filter(isObjectNode)
  return groups.length > 0 ? groups.reduce((total, child) => total + leafGroups(child), 0) : 1
}

/**
 * Counted through `collectTranslationLeaves`, the walker every reader uses, so
 * this answer cannot disagree with the one production reaches. `innerKey` is
 * null for a richText leaf, which no key count includes.
 */
function declaredKeys(tabSlug: string, tabNode: GroupSchema): number {
  return collectTranslationLeaves({ properties: { [tabSlug]: tabNode } }).filter(
    (leaf) => leaf.innerKey !== null,
  ).length
}

/**
 * The empty-slug clause is not defensive: `buildTranslationTabs` and
 * `schemaLookups` both skip such a tab, so counting it here would make the
 * derived number disagree with the field tree that actually ships.
 */
export function schemaShape(schema: SchemaRoot): SchemaShape {
  const tabs = Object.entries(schema.properties ?? {}).filter(
    (entry): entry is [string, GroupSchema] => entry[0].trim().length > 0 && isObjectNode(entry[1]),
  )
  // A walker that found nothing would let any floor placed under it pass.
  if (tabs.length === 0) throw new Error('schemaShape walked a schema with no tabs')
  return {
    tabs: tabs.length,
    leafGroups: tabs.reduce((total, [, node]) => total + leafGroups(node), 0),
    keys: tabs.reduce((total, [slug, node]) => total + declaredKeys(slug, node), 0),
  }
}
