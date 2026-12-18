import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeChangeHook,
  PayloadRequest,
} from 'payload'

import { readPublishedRow } from '@/lib/atlas/contentChange'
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
 *
 * A class's listing is the region whose list it is on, or `null` for none: published, and not
 * trashed. Only that changes what a region's page lists.
 */

const BEFORE = 'listingBefore'

const listedIn = (doc: { _status?: unknown; deletedAt?: unknown; region?: unknown }) =>
  doc._status === 'published' && !doc.deletedAt ? relationId(doc.region) : null

/** The published row's listing, which is what a visitor's list is built from. */
async function storedListing(req: PayloadRequest, id: number): Promise<number | null> {
  return listedIn(
    await readPublishedRow(req, 'events', id, { region: true, _status: true, deletedAt: true }),
  )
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

  let ids = leaves
  try {
    let { chainById } = await getRegionTree(req)
    if (leaves.some((id) => !chainById.has(id))) ({ chainById } = await reloadRegionTree(req))
    ids = leaves.flatMap((id) => chainById.get(id) ?? [id])
  } catch (error) {
    req.payload.logger.warn({ err: error, msg: 'Region ancestry unreadable; stamping the leaves' })
  }
  await req.payload.db.updateMany({
    collection: 'regions',
    where: { id: { in: [...new Set(ids)] } },
    data: { contentChangedAt: new Date().toISOString() },
    // A fixed order, so two writes stamping overlapping chains take their row locks alike.
    sort: 'id',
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
  if (req.context.fixture || operation !== 'update' || !originalDoc) return data
  const before =
    originalDoc._status === 'published'
      ? listedIn(originalDoc)
      : await storedListing(req, Number(originalDoc.id))
  const remembered = (req.context[BEFORE] ??= new Map<number, number | null>()) as Map<
    number,
    number | null
  >
  // Each write remembers its own start, and `afterChange` forgets it: a request that outlives a
  // rolled-back write (a job) never carries a state the database did not hold.
  remembered.set(Number(originalDoc.id), before)
  return data
}

/** `afterChange`: stamp the regions a class left, and those it joined. */
export const stampRegionsOnListing: CollectionAfterChangeHook = async ({ doc, operation, req }) => {
  const remembered = req.context[BEFORE] as Map<number, number | null> | undefined
  const id = Number(doc.id)
  const before = operation === 'create' ? null : remembered?.get(id)
  remembered?.delete(id)
  if (before === undefined) return doc

  // A draft save of a published class is a version, and leaves the row as it was: ask the row.
  const after =
    doc._status === 'published'
      ? listedIn(doc)
      : before === null
        ? null
        : await storedListing(req, id)
  if (before !== after) await stampChains(req, [before, after])
  return doc
}

/** `afterDelete`: a listed class that is deleted for good leaves its region's list. */
export const stampRegionsOnDelete: CollectionAfterDeleteHook = async ({ doc, req }) => {
  await stampChains(req, [listedIn(doc)])
  return doc
}
