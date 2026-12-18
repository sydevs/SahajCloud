import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeChangeHook,
  PayloadRequest,
} from 'payload'

import { getRegionTree, reloadRegionTree } from '@/lib/atlas/regionTree'
import { relationId } from '@/lib/utilities/relationId'

/**
 * A region's page lists the classes beneath it, so its sitemap `lastmod` is the newer of its own
 * `contentChangedAt` and its listed classes' (`resolveAtlasSitemap`). A class that leaves a
 * region's list takes its date with it, so this hands the region a stamp of its own at that
 * moment: the date never falls on a write (owner decision, #1427, 2026-12-17).
 *
 * Stamped, on the old and the new region and every ancestor of each, when a class:
 * - moves to another region,
 * - is published, unpublished, trashed, restored or deleted (any change to whether it is listed).
 *
 * ⚠ **Accepted, by the owner:**
 * - A class that simply **ends by the clock** drops off the list with no write, and may lower the
 *   date. Nothing runs at that moment, and the nightly sweep records no change.
 * - A region's **rename does not cascade**: its own date moves (`stampContentChange`), and the
 *   classes and child regions beneath it keep theirs, though their pages name it.
 *
 * The regions are written with `payload.db.updateMany`, beneath their hooks, so the visible-change
 * diff (`stampContentChange`) never sees them and cannot loop. It carries `req`, so the write
 * belongs to the class write's transaction.
 */

interface Listing {
  region: number | null
  listed: boolean
}

const BEFORE = 'listingBefore'

/** What a class's page is to the region lists: where it sits, and whether it is listed there. */
const listingOf = (doc: { _status?: unknown; deletedAt?: unknown; region?: unknown }): Listing => ({
  region: relationId(doc.region),
  listed: doc._status === 'published' && !doc.deletedAt,
})

/** The published row, which is what a visitor's list is built from — not the latest version. */
async function storedListing(req: PayloadRequest, id: number): Promise<Listing> {
  const row = await req.payload.findByID({
    collection: 'events',
    id,
    depth: 0,
    draft: false,
    trash: true,
    overrideAccess: true,
    select: { region: true, _status: true, deletedAt: true },
    req: { ...req, user: null } as PayloadRequest,
  })
  return listingOf(row)
}

/**
 * Stamp `regionIds` and every ancestor of each. Nothing to stamp costs nothing: the region tree is
 * read only once a region is named. A tree that cannot be read stamps the regions named alone,
 * and a region the request's tree predates is looked for in a fresh one.
 */
async function stampChains(req: PayloadRequest, regionIds: (number | null)[]): Promise<void> {
  if (req.context.fixture) return
  const leaves = regionIds.filter((id): id is number => id !== null)
  if (leaves.length === 0) return

  const ids = new Set(leaves)
  try {
    let tree = await getRegionTree(req)
    if (leaves.some((id) => !tree.chainById.has(id))) tree = await reloadRegionTree(req)
    for (const id of leaves) for (const member of tree.chainById.get(id) ?? []) ids.add(member)
  } catch (error) {
    req.payload.logger.warn({ err: error, msg: 'Region ancestry unreadable; stamping the leaves' })
  }
  await req.payload.db.updateMany({
    collection: 'regions',
    where: { id: { in: [...ids] } },
    data: { contentChangedAt: new Date().toISOString() },
    // A fixed order, so two writes stamping overlapping chains take their row locks alike.
    sort: 'id',
    returning: false,
    req,
  })
}

/**
 * `beforeChange`: remember where the **published** row stood. With drafts on, `originalDoc` is the
 * latest version, which is a pending draft and not what a visitor's list holds. A write touching
 * neither `_status`, `region` nor `deletedAt` cannot change the list, and remembers nothing.
 */
export const rememberListing: CollectionBeforeChangeHook = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  if (req.context.fixture || operation !== 'update' || !originalDoc) return data
  if (!['_status', 'region', 'deletedAt'].some((key) => key in data)) return data
  const before =
    originalDoc._status === 'published' && !originalDoc.deletedAt
      ? listingOf(originalDoc)
      : await storedListing(req, Number(originalDoc.id))
  const remembered = (req.context[BEFORE] ??= new Map<number, Listing>()) as Map<number, Listing>
  // Each write remembers its own start, and `afterChange` forgets it: a request that outlives a
  // rolled-back write (a job) never carries a state the database did not hold.
  remembered.set(Number(originalDoc.id), before)
  return data
}

/** `afterChange`: stamp the regions a class left, and those it joined. */
export const stampRegionsOnListing: CollectionAfterChangeHook = async ({ doc, operation, req }) => {
  if (req.context.fixture) return doc
  const remembered = req.context[BEFORE] as Map<number, Listing> | undefined
  const id = Number(doc.id)
  const before = operation === 'create' ? undefined : remembered?.get(id)
  // A new draft is on no list.
  if (operation === 'create' && doc._status !== 'published') return doc
  // An update that remembered nothing touched nothing the list shows.
  if (operation === 'update' && !before) return doc
  remembered?.delete(id)

  // A draft save of a published class is a version, and leaves the row as it was: ask the row.
  // A class that was not listed, and is not published now, is not listed.
  const after =
    doc._status === 'published'
      ? listingOf(doc)
      : before && !before.listed
        ? { region: before.region, listed: false }
        : await storedListing(req, id)

  const moved = before !== undefined && before.region !== after.region
  const stamp: (number | null)[] = []
  if (before?.listed && (!after.listed || moved)) stamp.push(before.region)
  if (after.listed && (!before?.listed || moved)) stamp.push(after.region)
  await stampChains(req, stamp)
  return doc
}

/** `afterDelete`: a listed class that is deleted for good leaves its region's list. */
export const stampRegionsOnDelete: CollectionAfterDeleteHook = async ({ doc, req }) => {
  const { listed, region } = listingOf(doc)
  if (listed) await stampChains(req, [region])
  return doc
}
