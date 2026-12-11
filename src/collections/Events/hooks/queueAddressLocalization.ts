import type { CollectionAfterChangeHook } from 'payload'

import { runQueueSoon } from '@/lib/jobs/runQueueSoon'
import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import type { Event } from '@/payload-types'

/**
 * afterChange: queue `localizeEventAddress` when a published offline class's
 * address needs naming in every locale — it was first published, or its place,
 * its typed street or town, or its languages changed.
 *
 * Read from `data` over `previousDoc`, never from `doc`: `doc` is the response,
 * narrowed by whatever `select` the caller sent (#1093), and `data` holds only
 * what this write sent, with the stored row standing in for the rest.
 *
 * ⚠ **A street or town typed over a Mapbox answer is copied everywhere.** The
 * save wrote it into one locale, and a manager who corrects an address means it
 * for every reader. The admin picker searches in the editing locale's language
 * (`AddressSearchField`), so an untouched answer reads back unchanged and
 * counts as no edit.
 */
export const queueAddressLocalization: CollectionAfterChangeHook<Event> = async ({
  data,
  doc,
  previousDoc,
  req,
}) => {
  if (req.context.skipAddressLocalization || req.context.fixture) return doc

  const previous = previousDoc as Partial<Event> | undefined
  const status = data._status ?? previous?._status
  const eventType = data.eventType ?? previous?.eventType
  if (status !== 'published' || eventType !== 'offline') return doc

  const before = previous?.address
  const after = { ...before, ...data.address }
  if (!after.mapboxId) return doc

  const placeChanged = after.mapboxId !== before?.mapboxId
  const typedOver =
    !placeChanged && (after.street !== before?.street || after.city !== before?.city)
  const languagesChanged = !sameSet(data.languages ?? previous?.languages, previous?.languages)
  const firstPublished = previous?._status !== 'published'
  if (!placeChanged && !typedOver && !languagesChanged && !firstPublished) return doc

  // A languages-only change keeps a typed address typed: a manual one has no
  // Mapbox names to fetch, and its source is what the save holds.
  const copySource = typedOver || isManualMapboxId(after.mapboxId)

  await req.payload.jobs.queue({
    task: 'localizeEventAddress',
    input: {
      eventId: Number(doc.id),
      sourceLocale: req.locale && isValidLocale(req.locale) ? req.locale : DEFAULT_LOCALE,
      copySource,
    },
    queue: 'default',
    req,
  })

  runQueueSoon({
    payload: req.payload,
    queue: 'default',
    label: 'queueAddressLocalization',
    context: { eventId: doc.id },
    afterCommit: true,
  })

  return doc
}

function sameSet(a: readonly string[] | null | undefined, b: readonly string[] | null | undefined) {
  const left = new Set(a ?? [])
  const right = new Set(b ?? [])
  return left.size === right.size && [...left].every((value) => right.has(value))
}
