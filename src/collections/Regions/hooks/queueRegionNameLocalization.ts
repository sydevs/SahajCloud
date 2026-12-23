import type { CollectionAfterChangeHook } from 'payload'

import { regionNames } from '@/lib/atlas/regionNames'
import { writeRegionNames } from '@/lib/atomicWrites/writeRegionNames'
import { runQueueSoon } from '@/lib/jobs/runQueueSoon'
import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'
import type { Region } from '@/payload-types'

/**
 * afterChange: queue `localizeRegionName` when a region needs naming in every locale — it was
 * created, its place changed, or it was renamed in English, which a locale without a Mapbox name
 * of its own copies.
 *
 * A rename in another locale queues nothing: it is that locale's own name, and the job would
 * hand every other locale Mapbox's again.
 */
export const queueRegionNameLocalization: CollectionAfterChangeHook<Region> = async ({
  data,
  doc,
  operation,
  previousDoc,
  req,
}) => {
  if (req.context.skipRegionNameLocalization) return doc
  const locale = req.locale && isValidLocale(req.locale) ? req.locale : DEFAULT_LOCALE

  // A new region is named in every locale at once, as the job names it without Mapbox: until
  // the job runs, a locale without a name refuses a save and sorts the region's lists at random.
  if (operation === 'create' && typeof doc.name === 'string' && doc.name) {
    await writeRegionNames({
      payload: req.payload,
      id: Number(doc.id),
      names: regionNames({ sourceLocale: locale, source: doc.name }),
      req,
    })
  }
  if (req.context.fixture) return doc

  const placeChanged = data.mapboxId !== undefined && data.mapboxId !== previousDoc?.mapboxId
  const renamedInEnglish =
    locale === DEFAULT_LOCALE && data.name !== undefined && data.name !== previousDoc?.name
  if (operation !== 'create' && !placeChanged && !renamedInEnglish) return doc

  await req.payload.jobs.queue({
    task: 'localizeRegionName',
    input: { regionId: Number(doc.id), sourceLocale: locale },
    queue: 'default',
    req,
  })
  runQueueSoon({
    payload: req.payload,
    queue: 'default',
    label: 'queueRegionNameLocalization',
    context: { regionId: doc.id },
    afterCommit: true,
  })
  return doc
}
