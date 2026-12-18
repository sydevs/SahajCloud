import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  CollectionBeforeChangeHook,
  CollectionBeforeDeleteHook,
  PayloadRequest,
} from 'payload'

import { readPublishedRow } from '@/lib/atlas/contentChange'
import { stampRegionChains } from '@/lib/atlas/stampRegionChains'
import type { FinishCheckInput } from '@/lib/schedule/scheduleStatus'
import { shouldFinish } from '@/lib/schedule/scheduleStatus'
import { relationId } from '@/lib/utilities/relationId'

const BEFORE = 'listingBefore'

/**
 * The region whose list a class is on: it is published, not trashed and not finished, which is
 * what the map draws (`drawnOnMapWhere`; `shouldFinish` is that test's twin). None otherwise.
 */
const listedIn = (doc: {
  _status?: unknown
  deletedAt?: unknown
  inactive?: unknown
  region?: unknown
  schedule?: unknown
}) =>
  doc._status === 'published' && !doc.deletedAt && !shouldFinish(doc as FinishCheckInput)
    ? relationId(doc.region)
    : null

/** The published row's listing, which is what a visitor's list is built from. */
async function storedListing(req: PayloadRequest, id: number): Promise<number | null> {
  return listedIn(
    await readPublishedRow(req, 'events', id, {
      region: true,
      _status: true,
      deletedAt: true,
      inactive: true,
      schedule: true,
    }),
  )
}

/** Each class's listing as its write began, by id: set before the write, forgotten after it. */
const remembered = (req: PayloadRequest) =>
  (req.context[BEFORE] ??= new Map<number, number | null>()) as Map<number, number | null>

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
  // Payload has merged the stored values into `data`, so a published class whose write leaves its
  // listing as it was (same status, region, trash state and finished state) stays on its list,
  // and nothing is read or remembered.
  const published = originalDoc._status === 'published'
  if (
    published &&
    data._status === originalDoc._status &&
    listedIn(data) === listedIn(originalDoc)
  ) {
    return data
  }
  const id = Number(originalDoc.id)
  // Each write remembers its own start, and `afterChange` forgets it: a request that outlives a
  // rolled-back write (a job) never carries a state the database did not hold.
  remembered(req).set(id, published ? listedIn(originalDoc) : await storedListing(req, id))
  return data
}

/**
 * `afterChange`: stamp the regions a class left and those it joined, and every ancestor of each,
 * when it moves, is published, unpublished, trashed, restored or finished by an edit. Trashing a
 * class that had already finished stamps nothing: it was off the list. A region's sitemap `lastmod` is
 * the newer of its own date and its listed classes' (#1427), so a class leaving a list would lower
 * it: the region takes a date of its own at that moment. The regions are written beneath their
 * hooks (`payload.db.updateMany`), so `stampContentChange` never sees them and cannot loop.
 *
 * ⚠ **Accepted by the owner:** a class that ends by the clock leaves its list with no write, and
 * may lower the date. A region's rename does not cascade to the pages beneath it.
 */
export const stampRegionsOnListing: CollectionAfterChangeHook = async ({
  data,
  doc,
  operation,
  req,
}) => {
  const id = Number(doc.id)
  const before = operation === 'create' ? null : remembered(req).get(id)
  remembered(req).delete(id)
  if (before === undefined) return doc

  // A create is whole in `data`. An update is asked of the row, which a draft save leaves as it
  // was. Never `doc`: a caller's `select` narrows it (#1093).
  const after = operation === 'create' ? listedIn(data) : await storedListing(req, id)
  if (before !== after) await stampRegionChains(req, [before, after])
  return doc
}

/** `beforeDelete`: remember where the class stood, as `afterDelete`'s `doc` may be narrowed. */
export const rememberListingOnDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  if (req.context.fixture) return
  remembered(req).set(Number(id), await storedListing(req, Number(id)))
}

/** `afterDelete`: a listed class that is deleted for good leaves its region's list. */
export const stampRegionsOnDelete: CollectionAfterDeleteHook = async ({ doc, req }) => {
  const id = Number(doc.id)
  const before = remembered(req).get(id)
  remembered(req).delete(id)
  if (before !== undefined) await stampRegionChains(req, [before])
  return doc
}
