import type { CollectionSlug, Sort, Where } from 'payload'

import { combineWhereConstraints, transformWhereQuery } from 'payload/shared'

/**
 * A collection whose list view is a tree, declared on `admin.custom`.
 *
 * Read on the server only, so it never meets the client config's stripping of
 * a top-level `custom`.
 */
export type TreeListConfig = {
  tree: { parentField: string }
}

/**
 * A tab listing one collection's subtree, declared on the `ui` field's
 * `admin.custom`. Payload serializes that, so every value here is data.
 */
export type TreeTableTab = {
  collectionSlug: CollectionSlug
  /** The field matching every descendant — `breadcrumbs.doc` on a nested collection. */
  descendantsField: string
  /** The words shown when the subtree is empty. */
  emptyLabel: string
  /** The field whose stored value decides which "New …" buttons show. */
  levelField: string
  newChildren: { label: string; params?: Record<string, string>; under: string[] }[]
  /** The field naming a row's parent. */
  parentField: string
  sort?: Sort
  /** Narrows the subtree — to the levels this tab lists, say. */
  where?: Where
}

/**
 * Which documents a tab's tree holds.
 *
 * Its own module so the declaration and the query cannot drift: the tab builds
 * its read from this, and `tests/int/regions.int.spec.ts` reads the same
 * declaration off the booted config and asks the database the same question.
 */
export function subtreeWhere(
  { descendantsField, where }: TreeTableTab,
  id: number | string,
): Where {
  return combineWhereConstraints([
    { [descendantsField]: { equals: id } },
    // A breadcrumb trail ends with the document itself, so its own row matches too.
    { id: { not_equals: id } },
    where,
  ])
}

/**
 * Whether the visitor has a filter on, which a tree cannot draw.
 *
 * ⚠ Not `where`'s own keys: clearing the last condition leaves `{ or: [] }`,
 * which has one. Payload's hoist reads a `?where[level][equals]=…` deep link
 * too, and wraps an empty `where` in an empty condition — so the count is of
 * conditions that constrain something.
 */
export function hasFilter(where: undefined | Where): boolean {
  return (transformWhereQuery(where ?? {}).or ?? []).some(({ and }) =>
    and?.some((condition) => Object.keys(condition).length > 0),
  )
}
