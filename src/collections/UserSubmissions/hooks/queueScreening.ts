import type { CollectionAfterChangeHook } from 'payload'

import { runQueueSoon } from '@/lib/jobs/runQueueSoon'

/**
 * afterChange (create): queue screening for a fresh submission.
 *
 * The job row is queued **inside the caller's transaction** (`req` passed) so a
 * rolled-back submission never leaves an orphaned job. That is also why the
 * queue run says `afterCommit` — see `runQueueSoon`, which owns that contract
 * and the autoRun safety net behind it.
 */
export const queueScreening: CollectionAfterChangeHook = async ({ data, doc, operation, req }) => {
  if (operation !== 'create') return doc
  // `pending` is the status a row carries while it waits to be screened, and only
  // a fresh intake carries it: an import, or a spec pinning a terminal status at
  // create time, has decided already, and re-screening would overwrite it.

  // ⚠ **Read from `data`, the input, never from `doc`** (#1093). A caller-set
  // `select` on the create narrows the `afterRead` projection, so
  // `POST …?select[id]=true` left `doc.status` undefined and this guard skipped
  // screening — no address check, no content scan, no `spam` verdict, delivered.
  if (data.status !== 'pending') return doc
  // The preview fixture's rows are invented: screening one queues its delivery mail.
  if (req.context.fixture) return doc

  // `user-submissions` ids are Postgres serials, and `screenSubmission` declares
  // `type: 'number'` for the row it names — so the narrowing is the task's own
  // contract, not an assumption made here.
  const submissionId = Number(doc.id)

  await req.payload.jobs.queue({
    task: 'screenSubmission',
    input: { submissionId },
    queue: 'screening',
    req,
  })

  runQueueSoon({
    payload: req.payload,
    queue: 'screening',
    label: 'queueScreening',
    context: { submissionId },
    afterCommit: true,
  })

  return doc
}
