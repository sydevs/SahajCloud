import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeChangeHook,
  PayloadRequest,
} from 'payload'

import { readPublishedRow } from '@/lib/atlas/contentChange'
import { getRegionTree, reloadRegionTree } from '@/lib/atlas/regionTree'
import { relationId } from '@/lib/utilities/relationId'

const BEFORE = 'listingBefore'

/** The region whose list a class is on: it is published and not trashed. None otherwise. */
const listedIn = (doc: { _status?: unknown; deletedAt?: unknown; region?: unknown }) =>
  doc._status === 'published' && !doc.deletedAt ? relationId(doc.region) : null

/** The published row's listing, which is what a visitor's list is built from. */
async function storedListing(req: PayloadRequest, id: number): Promise<number | null> {
  return listedIn(
    await readPublishedRow(req, 'events', id, { region: true, _status: true, deletedAt: true }),
  )
}

/**
 * Stamp `regionIds` and every ancestor of each, in the class write's transaction (`req`). The
 * region tree is read only once a region is named; one that cannot be read stamps the regions
 * named alone, and a region the request's tree predates is looked for in a fresh one.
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

/**
 * `afterChange`: stamp the regions a class left and those it joined, and every ancestor of each,
 * when it moves, is published, unpublished, trashed or restored. A region's sitemap `lastmod` is
 * the newer of its own date and its listed classes' (#1427), so a class leaving a list would lower
 * it: the region takes a date of its own at that moment. The regions are written beneath their
 * hooks (`payload.db.updateMany`), so `stampContentChange` never sees them and cannot loop.
 *
 * ⚠ **Accepted by the owner:** a class that ends by the clock leaves its list with no write, and
 * may lower the date. A region's rename does not cascade to the pages beneath it.
 */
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
