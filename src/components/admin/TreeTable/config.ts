import type { Sort, Where } from 'payload'

import { combineWhereConstraints } from 'payload/shared'

/**
 * How many documents one tree holds, in a list or a tab. A tree needs all of
 * them at once: a row whose parent is missing is drawn at the top level.
 */
// shortcut: no paging (850 regions load in 0.3 s, 5,000 in 0.7 s); load children on expand past this.
export const TREE_LIMIT = 5000

/** A nested collection, declared on its `admin.custom`. */
export type TreeListConfig = {
  tree: { parentField: string }
}

/**
 * A tab listing everything beneath the open document, declared on the `ui`
 * field's `admin.custom`. Payload serializes that, so every value here is data.
 * The rows come from the document's own collection, which declares a
 * {@link TreeListConfig}.
 */
export type TreeTableTab = {
  /** The field matching every descendant — `breadcrumbs.doc` on a nested collection. */
  descendantsField: string
  /** Shown when there is nothing beneath the document. */
  emptyLabel: string
  /** The document's own field that `createParams` is keyed by. */
  levelField: string
  /** What the create form starts with, besides `parent`, by the document's level. */
  createParams: Record<string, Record<string, string>>
  sort?: Sort
  /** Narrows the tree — to the levels this tab lists, say. */
  where?: Where
}

/** Which documents a tab's tree holds: everything beneath `id`, and not `id` itself. */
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
 * Whether a list's address searches or filters it.
 *
 * ⚠ Ask it of the address the rows were read by, on the server. The browser's
 * own query runs ahead of them, and a tree drawn from that as a search clears
 * would open on the few rows that matched.
 */
export function hasFilter(searchParams: Record<string, unknown> | undefined): boolean {
  return Object.keys(searchParams ?? {}).some((key) => key === 'search' || key.startsWith('where'))
}
