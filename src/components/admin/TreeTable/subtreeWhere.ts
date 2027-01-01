import type { DocumentTreeConfig } from './DocumentTree'
import type { CollectionSlug, Sort, Where } from 'payload'

/**
 * A tab listing one collection's subtree, declared on the `ui` field's
 * `admin.custom`. Payload serializes that, so every value here is data.
 */
export type TreeTableTab = DocumentTreeConfig & {
  collectionSlug: CollectionSlug
  /** The field matching every descendant — `breadcrumbs.doc` on a nested collection. */
  descendantsField: string
  /** The words shown when the subtree is empty. */
  emptyLabel: string
  /** The field whose stored value decides which "New …" buttons show. */
  levelField?: string
  newChildren?: { label: string; params?: Record<string, string>; under?: string[] }[]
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
  return {
    and: [
      { [descendantsField]: { equals: id } },
      // A breadcrumb trail ends with the document itself, so its own row matches too.
      { id: { not_equals: id } },
      ...(where ? [where] : []),
    ],
  }
}
