import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeChangeHook,
  PayloadRequest,
} from 'payload'

import { getRegionTree } from '@/lib/atlas/regionTree'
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

/** Stamp `regionIds` and every ancestor of each. */
async function stampChains(req: PayloadRequest, regionIds: (number | null)[]): Promise<void> {
  if (req.context.fixture) return
  const { chainById } = await getRegionTree(req)
  const ids = new Set<number>()
  for (const id of regionIds) {
    if (id !== null) for (const member of chainById.get(id) ?? [id]) ids.add(member)
  }
  if (ids.size === 0) return
  await req.payload.db.updateMany({
    collection: 'regions',
    where: { id: { in: [...ids] } },
    data: { contentChangedAt: new Date().toISOString() },
    returning: false,
    req,
  })
}

/**
 * `beforeChange`: remember where the **published** row stood. With drafts on, `originalDoc` is the
 * latest version, which is a pending draft and not what a visitor's list holds.
 */
export const rememberListing: CollectionBeforeChangeHook = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  if (operation !== 'update' || !originalDoc) return data
  const before =
    originalDoc._status === 'published' && !originalDoc.deletedAt
      ? listingOf(originalDoc)
      : await storedListing(req, Number(originalDoc.id))
  const remembered = (req.context[BEFORE] ??= new Map<number, Listing>()) as Map<number, Listing>
  // The first write of a request is the one that found the row as it was.
  if (!remembered.has(Number(originalDoc.id))) remembered.set(Number(originalDoc.id), before)
  return data
}

/** `afterChange`: stamp the regions a class left, and those it joined. */
export const stampRegionsOnListing: CollectionAfterChangeHook = async ({ doc, operation, req }) => {
  const remembered = req.context[BEFORE] as Map<number, Listing> | undefined
  const before = operation === 'create' ? undefined : remembered?.get(Number(doc.id))
  // A draft save of a published class is a version, and leaves the row as it was.
  const after =
    doc._status === 'published' ? listingOf(doc) : await storedListing(req, Number(doc.id))
  remembered?.set(Number(doc.id), after)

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
