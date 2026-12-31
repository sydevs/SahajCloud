import type { CollectionAfterChangeHook, CollectionBeforeDeleteHook } from 'payload'

import { readLiveRow } from '@/lib/atlas/contentChange'
import { stampRegionChains } from '@/lib/atlas/stampRegionDates'
import { relationId } from '@/lib/utilities/relationId'

/** The region whose list a class is on, or none. */
const listedIn = (doc: { publicStatus?: unknown; region?: unknown }) =>
  doc.publicStatus === 'public' ? relationId(doc.region) : null

/**
 * `afterChange`: when a class leaves one region's list or joins another's, date both, with their
 * ancestors. A region's `lastmod` is the newest of its own date and its listed classes' (#1427), so
 * a class leaving could lower it.
 *
 * shortcut: a class that ends by the clock leaves its list before `ExpireEvents` marks it
 * `finished`, so the date may dip until that job runs. Stamp from `schedule.lastDate` if it matters.
 */
export const stampRegionsOnListing: CollectionAfterChangeHook = async ({
  data,
  doc,
  previousDoc,
  req,
}) => {
  // shortcut: `previousDoc` may be a pending draft, so a draft that moves a class dates the regions
  // when it is saved, not published. Read the live row if drafts come to move classes.
  const before = listedIn(previousDoc)
  // ⚠ `data` over `previousDoc`, never `doc`, which a caller's `select` narrows (#1093).
  const after = listedIn({ ...previousDoc, ...data })
  if (before !== after) await stampRegionChains(req, [before, after])
  return doc
}

/** `beforeDelete`: the row is still there to read, and a refused delete rolls the stamp back. */
export const stampRegionsOnDelete: CollectionBeforeDeleteHook = async ({ id, req }) => {
  const row = await readLiveRow(req, 'events', id, { region: true, publicStatus: true })
  await stampRegionChains(req, [listedIn(row)])
}
