/**
 * Region-Subtree Write Scoping (Atlas managers)
 *
 * `atlas-region-manager` writes only inside the region subtree it owns — the regions
 * listing it in `managers`, plus every descendant via the nested-docs `breadcrumbs`
 * trail; `atlas-event-manager` owns none, so its grant narrows to the events naming
 * it. Wired into `createAccessConfig` after the role check, so it only tightens.
 *
 * The slug allowlist (`regions`, `events`) is deliberate rather than field
 * introspection: a stray `managers` field on a future collection must not opt it in
 * silently.
 */

import type { ContentSlug } from './types'
import type { BaseFilter, FieldAccess, PayloadRequest, Where } from 'payload'

import { isAdminManager, isManager } from './adminOnly'
import {
  getDocManagerFields,
  relationId,
  resolveManagedDocIds,
  userManagesAncestor,
  userManagesDocument,
} from './documentManagers'

/** Collections whose writes are scoped to the region manager's owned-region subtree. */
const REGION_SUBTREE_COLLECTIONS = new Set<ContentSlug>(['regions', 'events'])

/** True when the collection participates in region-subtree write scoping. */
export function isRegionSubtreeCollection(collection: ContentSlug): boolean {
  return REGION_SUBTREE_COLLECTIONS.has(collection)
}

interface ScopeArgs {
  req: PayloadRequest
  collection: ContentSlug
  operation: 'create' | 'update' | 'delete'
  /** Present for single-document update/delete. */
  id?: number | string
  /** Present for create (the incoming document). */
  data?: unknown
}

/**
 * Resolve the region ids the user owns plus all descendants — the subtree their
 * writes are confined to. One-to-two queries regardless of tree depth (see
 * `resolveManagedDocIds`).
 */
export function resolveOwnedRegionIds(req: PayloadRequest, userId: number): Promise<number[]> {
  const regionFields = getDocManagerFields(req.payload, 'regions')
  return resolveManagedDocIds(req, 'regions', userId, regionFields)
}

/**
 * `filterOptions` for region relationships (events.region, regions.parent): an
 * active non-admin manager picks only from their owned-region subtree; admins and
 * other users see all regions.
 *
 * ⚠ **`keepCurrent` is the region the document already holds, and a document that
 * can hold one owes it.** `validateFilterOptions` re-runs on every save with no
 * exemption for an unchanged value, so without it neither an event assignee nor a
 * region manager's own top region could be saved. It is the posted value, so it is
 * no permission to move one — `scopeRegionSubtreeWrite` does that at the row level.
 */
export async function ownedRegionFilterOptions(
  { req }: { req: PayloadRequest },
  keepCurrent?: null | number | string,
): Promise<Where | boolean> {
  const user = req.user
  if (!isManager(user)) {
    return true
  }
  const ownedRegionIds = await resolveOwnedRegionIds(req, Number(user.id))
  const current = relationId(keepCurrent)
  const selectable =
    current !== null && !ownedRegionIds.includes(current)
      ? [...ownedRegionIds, current]
      : ownedRegionIds
  return selectable.length ? { id: { in: selectable } } : false
}

/**
 * Narrow a role-granted write to the manager's owned-region subtree.
 *
 * Returns:
 * - `boolean` for create (validates the incoming `parent`/`region`) and for
 *   single-document update/delete (`id` present).
 * - `Where` for list-level update/delete (no `id`), and for every region
 *   delete — `deleteByID` answers a `Where` that misses the row with 403.
 */
export async function scopeRegionSubtreeWrite({
  req,
  collection,
  operation,
  id,
  data,
}: ScopeArgs): Promise<boolean | Where> {
  const userId = Number(req.user!.id)
  const ownedRegionIds = await resolveOwnedRegionIds(req, userId)

  if (collection === 'regions') {
    if (operation === 'create') {
      // No parent chosen yet (opening the create form, or default-populated
      // doc behind the capability check) — allowed when they own a region. Once
      // a parent is set, it must be inside the owned subtree.
      const parentId = relationId((data as { parent?: unknown } | null)?.parent)
      if (parentId !== null) return ownedRegionIds.includes(parentId)
      return ownedRegionIds.length > 0
    }
    if (operation === 'delete') {
      // Only what they could have created: a region beneath one they own, never
      // the region they are listed on, which is the manager above them's to
      // remove. Whether the subtree may go at all is `refuseDeleteWhileInUse`'s.
      return ownedRegionIds.length ? { parent: { in: ownedRegionIds } } : false
    }
    const posted = (data as { parent?: unknown } | null)?.parent
    const newParentId = relationId(posted)
    // ⚠ **Any posted parent that is not an owned region is a move, an empty one
    // included** — it makes the region a root, outside every manager above it.
    // Access sees the raw body, and Payload reads `''`, `'none'` and `'null'` as
    // empty only after it, so test for "not an owned id", never for `null`.
    const leavesSubtree =
      posted !== undefined && (newParentId === null || !ownedRegionIds.includes(newParentId))
    if (id !== undefined) {
      if (!ownedRegionIds.includes(Number(id))) return false
      if (!leavesSubtree) return true
      // ⚠ **A posted parent that repeats the stored one is not a re-parent.**
      // Payload's admin posts the whole document, and a subtree ROOT's own parent
      // sits above the subtree — so refusing every outside parent refused every
      // save of the one region the manager is listed on.
      const stored = (await req.payload.findByID({
        collection: 'regions',
        id,
        depth: 0,
        // Answers about the row the caller already reached, not about what they may
        // read; the stored parent is consulted only here, where the posted one is
        // otherwise about to be refused.
        overrideAccess: true,
        disableErrors: true,
        select: { parent: true },
        req,
      })) as { parent?: unknown } | null
      return stored !== null && newParentId === relationId(stored.parent)
    }
    // Bulk update: no one stored value to compare, so it is a re-parent attempt.
    if (leavesSubtree) return false
    return ownedRegionIds.length ? { id: { in: ownedRegionIds } } : false
  }

  // events
  if (operation === 'create') {
    // No region chosen yet (opening the create form, or default-populated doc
    // behind the capability check) — allowed when they own a region. Once a
    // region is set, it must be inside the owned subtree.
    const regionId = relationId((data as { region?: unknown } | null)?.region)
    if (regionId !== null) return ownedRegionIds.includes(regionId)
    return ownedRegionIds.length > 0
  }

  // update / delete (delete with `trash: true` = soft-delete an event). A
  // re-home must keep the event inside the owned subtree — reject moving it to a
  // region they don't own (delete carries no data, so this is a no-op there).
  const newRegionId = relationId((data as { region?: unknown } | null)?.region)
  if (id !== undefined) {
    const event = (await req.payload.findByID({
      collection: 'events',
      id,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
      trash: true,
      req,
    })) as { region?: unknown; manager?: unknown } | null
    if (!event) return false
    const regionId = relationId(event.region)
    // ⚠ **A posted region that repeats the stored one is not a re-home.**
    // Payload's admin posts the whole document, and an event assignee owns no region
    // at all — so refusing every outside region refused every save of the event
    // their role comes from, which is also the save that re-verifies it.
    if (newRegionId !== null && newRegionId !== regionId && !ownedRegionIds.includes(newRegionId)) {
      return false
    }
    if (regionId !== null && ownedRegionIds.includes(regionId)) return true
    return relationId(event.manager) === userId
  }
  // Bulk update: no one stored row to compare, so an outside region is a
  // re-home attempt.
  if (newRegionId !== null && !ownedRegionIds.includes(newRegionId)) return false
  // Skip an empty `in` (matches nothing, and some adapters dislike it) — the
  // manager clause alone still scopes correctly when the user owns no regions.
  const mine: Where = { manager: { equals: userId } }
  return ownedRegionIds.length ? { or: [{ region: { in: ownedRegionIds } }, mine] } : mine
}

/**
 * `admin.baseFilter` for a region-scoped collection: a non-admin manager's list
 * holds what they may edit, not the project-wide read.
 *
 * ⚠ **A list filter, not access.** It narrows the list view, its drawers, the
 * rich-text link picker and a relationship inside a Lexical block; a document opened
 * by its URL, a relationship select and the REST API still read project-wide.
 *
 * ⚠ **Only the block case can refuse a save.** `BlocksFeature` ANDs this filter
 * into a block relationship's `filterOptions`, which validates in the normal pass so
 * `validateFilterOptions` enforces it; a link node validates `onChange` and skips it.
 */
export const managedListFilter =
  (collection: ContentSlug): BaseFilter =>
  async ({ req }) => {
    if (!isManager(req.user)) return null
    const scope = await scopeRegionSubtreeWrite({ req, collection, operation: 'update' })
    return typeof scope === 'object' ? scope : { id: { exists: false } }
  }

/**
 * Whether this request's user may hand out a role on a row sitting in `regionId`.
 *
 * Writing a `managers` field grants the role, because the listing **is** the role —
 * so admins, plus a region manager whose own subtree holds the row, and never an
 * event assignee, who could otherwise reassign or disown their own event.
 */
async function maySetManagerOn(
  req: PayloadRequest,
  regionId: number | string | null | undefined,
): Promise<boolean> {
  if (isAdminManager(req.user)) return true
  if (!isManager(req.user)) return false

  const ownedRegionIds = await resolveOwnedRegionIds(req, Number(req.user.id))
  if (!ownedRegionIds.length) return false
  if (regionId === null || regionId === undefined) return true
  return ownedRegionIds.includes(Number(regionId))
}

/**
 * Whether this request's user may name managers anywhere at all: an admin, or a
 * region manager who owns a region. `POST /api/managers/invite-by-email` asks it
 * before finding or creating an account for the manager pickers.
 *
 * ⚠ **The gate on creating an account, never on assigning one.** An account with
 * no listing holds no role and is sent no invitation, so where it may be named is
 * still the two field locks' answer, on the Save that names it.
 *
 * ⚠ **It is `maySetManagerOn`'s no-row answer, far looser than any row-level
 * test**, enough only because `createManagerAccount` fixes every field it writes.
 */
export function mayAssignManagers(req: PayloadRequest): Promise<boolean> {
  return maySetManagerOn(req, null)
}

/**
 * Whether this request's user may see the contact details of the managers a
 * region or an event names: an admin, the event's own manager, or an active
 * manager whose owned subtree holds the region — so never a sub-region's
 * (#908). The one gate for the contacts table and `Events.activityLog`.
 *
 * `region` and `manager` are the stored row's, never what a form posted.
 */
export async function mayReadManagerContacts(
  req: PayloadRequest,
  place: { region?: unknown; manager?: unknown },
): Promise<boolean> {
  if (isAdminManager(req.user)) return true
  if (!isManager(req.user)) return false

  const userId = Number(req.user.id)
  if (relationId(place.manager) === userId) return true
  const regionId = relationId(place.region)
  if (regionId === null) return false
  return (await resolveOwnedRegionIds(req, userId)).includes(regionId)
}

/**
 * `Events.activityLog`, which records where each reminder went: readable as
 * {@link mayReadManagerContacts} answers for the row.
 *
 * ⚠ With no row — a `where`, a `sort`, `/api/access` — it answers for admins
 * alone, and a read selecting the log without `region` and `manager` is
 * refused rather than re-read.
 */
export const eventContactsFieldAccess: FieldAccess = ({ doc, req }) => {
  if (isAdminManager(req.user)) return true
  if (!doc) return false
  return mayReadManagerContacts(req, doc as { region?: unknown; manager?: unknown })
}

/** `Regions.managers` — the row is the region, so its own id is the subtree test. */
export const regionManagersFieldAccess: FieldAccess = ({ id, req }) => maySetManagerOn(req, id)

/**
 * `Events.manager` — the event's region decides, read off the stored row. The
 * subtree test is about where the event sits, not where a caller proposes to
 * move it, and `scopeRegionSubtreeWrite` already refuses a move out of the
 * subtree at the row level. The rule is declared on `update` alone, so there is
 * always a stored row or no row at all.
 */
export const eventManagerFieldAccess: FieldAccess = ({ doc, req }) =>
  maySetManagerOn(req, relationId((doc as { region?: unknown } | undefined)?.region))

/**
 * Whether a manager already holds a document through what sits above it, so naming
 * them on it grants nothing new. The invitation queue reads it to stay quiet when a
 * region manager is named on a class or sub-region they already look after.
 *
 * ⚠ **An event's ancestor is its `region`, and only this module may say so.**
 * `documentManagers.ts` finds ancestors by introspection, which reaches a
 * self-referential `parent` and nothing else — `events.region` points at another
 * collection, so no field shape identifies it as inheritance. Every other collection
 * defers to `userManagesAncestor` there, the one implementation of the walk.
 */
export async function managesThroughAncestor(
  req: PayloadRequest,
  collection: string,
  doc: Record<string, unknown>,
  managerId: number | string,
): Promise<boolean> {
  if (collection === 'events') {
    const regionId = relationId(doc.region)
    if (regionId === null) return false
    // The whole region, ancestors included: an event is below all of them.
    return userManagesDocument(
      req,
      'regions',
      managerId,
      regionId,
      getDocManagerFields(req.payload, 'regions'),
    )
  }
  const slug = collection as ContentSlug
  const docId = relationId(doc.id)
  if (docId === null) return false
  return userManagesAncestor(req, slug, managerId, docId, getDocManagerFields(req.payload, slug))
}
