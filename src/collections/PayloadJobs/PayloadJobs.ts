import type { CollectionConfig, Payload, PayloadRequest, Where } from 'payload'

import type { PayloadJob } from '@/payload-types'
import { isAdminManager } from '@/plugins/access/adminOnly'
import type { PurgeWindow, RetentionConfig } from '@/types/retention'

/**
 * How long a finished job row is kept. Long enough that a transcript's status
 * survives a weekend of nobody looking, short enough that the table stays a
 * recent-history table rather than an append-only log.
 */
export const JOB_RETENTION_DAYS = 7

/**
 * The one window, and why it names two markers rather than a date alone.
 *
 * Only a **finished** row is swept — completed, or errored with no retry left.
 * A queued row is old because its `waitUntil` has not arrived, and deleting it
 * would cancel work nobody asked to cancel. A queued row carries neither
 * marker, so it is unreachable from here rather than excluded by a clause.
 */
export const JOB_PURGE_WINDOWS: PurgeWindow[] = [
  {
    // ⚠ **The sweep runs nightly, and nothing here is tuned to a cadence** (#987).
    // `JOB_RETENTION_DAYS` is the whole bound: a row lives its full week either way,
    // and only stops surviving the extra nought-to-seven days a weekly sweep added.
    days: JOB_RETENTION_DAYS,
    name: 'finishedJobs',
    where: (cutoff): Where => ({
      or: [
        { completedAt: { less_than: cutoff } },
        { and: [{ hasError: { equals: true } }, { updatedAt: { less_than: cutoff } }] },
      ],
    }),
  },
]

/**
 * The only place `payload-jobs` is configured by this app.
 *
 * Payload builds that collection itself, so retention cannot be declared on a
 * schema file as every other swept collection declares it. `@experimental`
 * `jobs.jobsCollectionOverrides` is the one seam that reaches its `custom` (#987).
 *
 * ⚠ **Spread the collection rather than rebuilding it.** Payload sanitizes
 * whatever comes back as the whole jobs collection, so a missing field is a
 * missing column. A hook added here would also need `jobs.runHooks`, which the
 * app does not set — Payload warns and the hook never runs.
 */
export const payloadJobsOverrides = ({
  defaultJobsCollection,
}: {
  defaultJobsCollection: CollectionConfig
}): CollectionConfig => ({
  ...defaultJobsCollection,
  admin: {
    ...defaultJobsCollection.admin,
    // Payload ships this collection `hidden: true`, which unregisters its routes
    // too, so nobody could reach the Jobs UI. `restrictPayloadSystemEntities`
    // already holds access to admins; this is the nav half. ⚠ `accessPlugin`
    // never sees `payload-jobs`, so nothing composes project visibility over it.
    hidden: ({ user }: { user: unknown }) => !isAdminManager(user as PayloadRequest['user']),
  },
  custom: {
    ...defaultJobsCollection.custom,
    // ⚠ **This window is the other half of `deleteJobOnComplete: false`.** That flag is
    // global, so every queue's rows survive their run and nothing but this window bounds the
    // table. Turning the flag back on would strip the status a meditation transcript derives
    // from its job row.
    retention: { windows: JOB_PURGE_WINDOWS } satisfies RetentionConfig,
  },
})

/**
 * How long a `processing` row may stand before the sweep treats it as dead.
 *
 * ⚠ **This measures time since pick-up, not time since a sign of life.** Payload
 * writes the row when it claims it and again when it finishes, nothing in between
 * for a plain task. So the window has to clear the longest run a *healthy* task
 * can have, or the sweep cancels one still working.
 *
 * An hour clears `TRANSCRIPTION_STALL_MS` (30 min) and `IMPORT_STALL_MS` (15 min)
 * twice over. `job-retention.spec.ts` holds it above both, so a job that can
 * legitimately run longer has to raise this rather than lose a run to it.
 */
export const STALE_JOB_MS = 60 * 60 * 1000

/**
 * Cancel every job a dead container left `processing`, and answer those rows.
 * Payload never recovers one, and while it stands
 * `countRunnableOrActiveJobsForQueue` stops its schedule queueing another. A
 * cancelled row is `hasError`, so the window above sweeps it.
 *
 * ⚠ **Deliberately gates on the window alone.** Running here is not proof the
 * row's owner died — a rolling deploy sweeps from the new container while the
 * old one is still finishing its job. {@link STALE_JOB_MS} is the whole
 * discriminator, which is why it is not shorter.
 */
export async function cancelStaleJobs(
  payload: Payload,
): Promise<Pick<PayloadJob, 'id' | 'input' | 'taskSlug'>[]> {
  const before = new Date(Date.now() - STALE_JOB_MS).toISOString()
  try {
    const { docs } = await payload.find({
      collection: 'payload-jobs',
      where: { and: [{ processing: { equals: true } }, { updatedAt: { less_than: before } }] },
      depth: 0,
      pagination: false,
      overrideAccess: true,
      select: { input: true, taskSlug: true },
    })
    if (docs.length === 0) return []
    // ⚠ **The rows come back read, not re-read after the cancel.** `jobs.cancel`
    // returns nothing and skips a row that finished in between, so a caller acting
    // on one of these has to tolerate a run that landed after all.
    await payload.jobs.cancel({ where: { id: { in: docs.map(({ id }) => id) } } })
    return docs
  } catch (err) {
    // Logs rather than throws: a failed cleanup must not end the sweep that runs
    // hourly (`@/jobs/RecoverLostJobs/RecoverLostJobs`).
    payload.logger.error({ err, msg: 'Could not cancel stale jobs' })
    return []
  }
}
