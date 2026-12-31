import type {
  CollectionAfterChangeHook,
  CollectionBeforeChangeHook,
  CollectionBeforeDeleteHook,
  PayloadRequest,
} from 'payload'

import { readLiveRow } from '@/lib/atlas/contentChange'
import { stampRegionChains } from '@/lib/atlas/stampRegionDates'
import { relationId } from '@/lib/utilities/relationId'

/** The region whose list a class is on, or none. ⚠ `publicStatus` is stamped before these hooks. */
const listedIn = (doc: { publicStatus?: unknown; region?: unknown }) =>
  doc.publicStatus === 'public' ? relationId(doc.region) : null

const liveListing = async (req: PayloadRequest, id: number) =>
  listedIn(await readLiveRow(req, 'events', id, { region: true, publicStatus: true }))

/** Each class's listing before its write, by id, where the write may change it. */
const listingsBefore = (req: PayloadRequest) =>
  (req.context.listingsBefore ??= new Map()) as Map<number, number | null>

/** `beforeChange`: remember the class's listing, unless this write cannot change it. */
export const rememberListing: CollectionBeforeChangeHook = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  // A create's `originalDoc` is `{}`.
  if (operation !== 'update') return data
  const id = Number(originalDoc.id)
  // A write refused after this hook never reaches `afterChange`, so its entry may still be here.
  listingsBefore(req).delete(id)

  const before = listedIn(originalDoc)
  const originalIsLive = originalDoc._status === 'published'
  const draftOverPublic = data._status === 'draft' && data.publicStatus === 'public'
  const unchanged = listedIn(data) === before && (originalIsLive || before === null)
  if (draftOverPublic || unchanged) return data

  // A pending draft may name another region than the live row, whose list the class is on.
  listingsBefore(req).set(id, originalIsLive ? before : await liveListing(req, id))
  return data
}

/**
 * `afterChange`: stamp the region a class left and the one it joined, with their ancestors. A
 * region's `lastmod` is the newer of its own date and its listed classes' (#1427), so a class
 * leaving would otherwise lower it.
 *
 * shortcut: a class that ends by the clock leaves its list before `ExpireEvents` marks it
 * `finished`, so the date may dip until that job runs. Stamp from `schedule.lastDate` if it matters.
 */
export const stampRegionsOnListing: CollectionAfterChangeHook = async ({
  data,
  doc,
  operation,
  req,
}) => {
  const id = Number(doc.id)
  const before = operation === 'create' ? null : listingsBefore(req).get(id)
  if (before === undefined) return doc
  // Never `doc`, which a caller's `select` narrows (#1093); a version restore narrows `data` too.
  const after = operation === 'create' ? listedIn(data) : await liveListing(req, id)
  if (before !== after) await stampRegionChains(req, [before, after])
  return doc
}

/** `beforeDelete`: the row is still there to read, and a refused delete rolls the stamp back. */
export const stampRegionsOnDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  await stampRegionChains(req, [await liveListing(req, Number(id))])
}
