import type { CollectionAfterChangeHook } from 'payload'

import { runQueueSoon } from '@/lib/jobs/runQueueSoon'
import { DEFAULT_LOCALE } from '@/lib/locales'

/**
 * Queue `refreshEventLabels` when a region is renamed in English: a class auto-titled
 * from it is listed in the admin under a stored English label naming the old name.
 */
export const queueEventLabelRefresh: CollectionAfterChangeHook = async ({
  doc,
  previousDoc,
  operation,
  req,
}) => {
  if (operation !== 'update' || req.context?.fixture || previousDoc?.name === doc.name) return doc
  if ((req.locale ?? DEFAULT_LOCALE) !== DEFAULT_LOCALE) return doc

  await req.payload.jobs.queue({
    task: 'refreshEventLabels',
    input: { regionId: Number(doc.id) },
    queue: 'default',
    req,
  })
  runQueueSoon({
    payload: req.payload,
    queue: 'default',
    label: 'queueEventLabelRefresh',
    context: { regionId: doc.id },
    afterCommit: true,
  })
  return doc
}
