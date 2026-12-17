import type { CollectionBeforeDeleteHook, CollectionSlug, Payload, PayloadRequest } from 'payload'

import { APIError } from 'payload'

/**
 * A single cascade target: the child collection and the field on that child
 * that references the parent being deleted.
 */
export interface CascadeRule {
  /** Child collection to clean up */
  collection: CollectionSlug
  /** Field on the child collection that references the parent */
  field: string
}

/**
 * The hook, carrying the rules it was built with.
 *
 * ⚠ **Read by `CleanupOrphanedMedia`, which must not mistake a child for a user.** A
 * cascade child's pointer at its parent is deleted *with* the parent, so it can never be the
 * reason the parent is still in use — but the orphan sweep discovers references by walking
 * every collection's fields, and `transcripts.source` reads exactly like a reference to the
 * `files` row it depends on. Without this, one cue row made a recording immortal (#1016).
 * The rules are published here rather than restated there, so a new cascade cannot arm the
 * same leak silently.
 */
export type CascadeHook = CollectionBeforeDeleteHook & {
  cascadeRules: readonly CascadeRule[]
}

/**
 * A `beforeDelete` hook that deletes every child row whose `field` references the parent
 * being deleted. For composition relationships ("child has no meaning without parent"), not
 * shared-resource references. A **self-referential** rule (`regions.parent`) recurses through
 * each child's own delete, so a tree goes leaves first.
 *
 * PayloadCMS generates relationship FKs with `ON DELETE SET NULL`, which is fatal for a child
 * whose pointer at the parent is `required: true`: the parent's delete leaves rows the admin
 * can neither load nor save. Relationship fields take no config-level cascade
 * (payloadcms/payload#11177, PR #1209), so this runs before the DB-level FK.
 */
export function deleteChildren(...rules: CascadeRule[]): CascadeHook {
  const cascade: CollectionBeforeDeleteHook = async ({ collection, id, req }) => {
    for (const rule of rules) {
      const { errors } = await req.payload.delete({
        collection: rule.collection,
        where: {
          [rule.field]: polymorphicField(req, rule)
            ? { equals: { relationTo: collection.slug, value: id } }
            : { equals: id },
        },
        // Nothing reads the deleted rows, and the config's `defaultDepth` would
        // populate every child's relationships on the way out. A `select` would
        // also skip the children's virtual fields, but its type is per
        // collection and this helper is generic.
        depth: 0,
        // An already-trashed child is still a physical row, and the parent's own physical
        // delete would trip on its FK. (`payload.delete()` always removes the row and fires
        // `beforeDelete`; soft delete is an `update` writing `deletedAt`.)
        trash: true,
        req,
      })
      // ⚠ **A child it cannot delete fails the parent's delete.** A bulk delete reports such
      // a row in `errors` rather than throwing, so unchecked the parent went regardless and
      // left exactly the orphan this exists to prevent. A single delete rolls its children
      // back; a bulk delete of several parents commits the rest — there is no per-row savepoint.
      if (errors.length) {
        throw new APIError(
          `${collection.slug} #${id} was not deleted: its ${rule.collection} could not be. ${errors.map((error) => error.message).join('; ')}`,
          500,
          undefined,
          errors.every((error) => error.isPublic),
        )
      }
    }
  }

  return Object.assign(cascade, { cascadeRules: rules })
}

/**
 * Whether the child's referencing field is polymorphic, read off the child's own config.
 * ⚠ **Derived, never declared:** the object form needs the parent's slug, which is the
 * collection this hook is registered on, so a rule free to state it is free to state the
 * wrong one — which compiles, deletes nothing, and fails the parent's delete on the FK.
 */
function polymorphicField(req: PayloadRequest, rule: CascadeRule): boolean {
  // `flattenedFields`, because sanitization splices a row, a collapsible or an unnamed group
  // straight into the top level. A dotted `field` reaches no top-level entry, so it keeps the
  // single-target form.
  const field = req.payload.collections?.[rule.collection]?.config?.flattenedFields?.find(
    (candidate) => 'name' in candidate && candidate.name === rule.field,
  )
  return !!field && 'relationTo' in field && Array.isArray(field.relationTo)
}

/**
 * The `<collection>.<field>` pairs `parentCollection` deletes when one of its
 * own rows goes, read off the `deleteChildren` hooks it registers.
 *
 * Derived, never declared by a caller: a list restated elsewhere drifts the day
 * a cascade is added, and the drift re-arms the storage leak above rather than
 * breaking a build. The structural test is here, beside the property it reads,
 * so a second consumer gets the same answer.
 */
export function cascadeChildPairs(payload: Payload, parentCollection: string): Set<string> {
  const hooks =
    payload.collections?.[parentCollection as CollectionSlug]?.config?.hooks?.beforeDelete
  const pairs = (hooks ?? []).flatMap((hook) =>
    isCascadeHook(hook) ? hook.cascadeRules.map((rule) => `${rule.collection}.${rule.field}`) : [],
  )
  return new Set(pairs)
}

const isCascadeHook = (hook: unknown): hook is CascadeHook =>
  typeof hook === 'function' && Array.isArray((hook as Partial<CascadeHook>).cascadeRules)
