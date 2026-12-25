import type { CollectionAfterChangeHook } from 'payload'

import { runQueueSoon } from '@/lib/jobs/runQueueSoon'

/**
 * Queue `refreshEventLabels` when a region is renamed or given a new place or level: a class auto-titled
 * from it is listed in the admin under a stored label naming its old name on the atlas.
 */
export const queueEventLabelRefresh: CollectionAfterChangeHook = async ({
  doc,
  previousDoc,
  operation,
  req,
}) => {
  if (operation !== 'update' || req.context?.fixture) return doc
  // A new place or level renames it on the atlas (`namePlace`).
  const same = (key: string) => previousDoc?.[key] === doc[key]
  if (same('name') && same('mapboxId') && same('level')) return doc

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
