import type { Payload, TaskConfig } from 'payload'

import { createElement } from 'react'

import { DigestEmail, type DigestEmailProps } from '@/emails/DigestEmail'
import { runClock } from '@/lib/jobs/runClock'
import { pickChannel } from '@/lib/notifications'
import { managerRoles } from '@/lib/notifications/managerRoles'
import { headerDisplayName, stripNewlines } from '@/lib/utilities/emailSafeText'
import type { DigestWatermarks, Manager, TaskSendDigests } from '@/payload-types'
import { getEmailBrand, isQuotaError, MANAGER_EMAIL_FROM, renderEmail } from '@/plugins/email'
import { capture } from '@/plugins/sentry/capture'

import { buildDigest } from './buildDigest'

/**
 * How many emails a run may have sent before its month-only digests wait for tomorrow: this
 * job's share of the mail plan's daily limit (`docs/rules/email.md`).
 *
 * ⚠ **Per run**, so a run queued by hand the same day sends as many again.
 */
export const DAILY_DIGEST_BUDGET = 60

/**
 * Send one role's digest, its subject the role's heading then the summary line,
 * and say whether it went out.
 *
 * ⚠ **A failed send throws** (`docs/rules/email.md`), which leaves that role's
 * watermarks untouched so the next run covers the same window.
 *
 * The channel is the manager's own `open_items` method. No messaging transport
 * is wired yet, so a handle logs and moves on, as every other notification's
 * stub does.
 */
export async function sendDigest(args: {
  manager: Manager
  payload: Payload
  props: DigestEmailProps
}): Promise<boolean> {
  const { manager, payload, props } = args
  const { channel, destination } = pickChannel(manager, 'open_items')

  if (channel !== 'email' || !destination) {
    payload.logger.warn({
      channel,
      msg: `notifications: ${channel} channel not yet implemented — digest logged, not delivered`,
      managerId: manager.id,
    })
    return false
  }

  const brand = getEmailBrand('sahaj-atlas')
  await payload.sendEmail({
    from: `${headerDisplayName(brand.productName)} <${MANAGER_EMAIL_FROM}>`,
    subject: stripNewlines(`${props.heading}: ${props.summary}`),
    to: destination,
    ...(await renderEmail(createElement(DigestEmail, props))),
  })
  return true
}

/**
 * One digest email per manager per role, holding only what is due.
 *
 * CADENCE: 07:00 UTC daily on the hourly `nightly` autoRun — 06:00 enqueues, 07:00 runs
 * (`src/jobs/queues.ts`), after `recordAtlasSnapshot`, so an email quotes the home's figures.
 *
 * ⚠ **One schedule, not three** (`PACES` in `./buildDigest.ts`). ⚠ **One email per role,
 * never one per manager**: one manager's three hats each have their own pace and watermarks.
 *
 * Exactly-once: a run covers `(watermark, runStart]` and advances `Managers.digestWatermarks`
 * after it sends, so a retry re-sends nothing. A crash in between duplicates one email, which
 * beats dropping a month of open items.
 */
export const SendDigests: TaskConfig<'sendDigests'> = {
  slug: 'sendDigests',
  label: 'Send Digests',
  retries: 1,
  concurrency: { key: () => 'sendDigests', exclusive: true },
  outputSchema: [
    { name: 'managers', type: 'number', required: true },
    { name: 'sent', type: 'number', required: true },
    { name: 'quiet', type: 'number', required: true },
    { name: 'sectionsFailed', type: 'number', required: true },
    { name: 'failed', type: 'number', required: true },
    /** Roles left for tomorrow's run, by the budget or by a spent mail quota. */
    { name: 'held', type: 'number', required: true },
  ],
  schedule: [{ cron: '0 7 * * *', queue: 'nightly' }],
  handler: async ({ req }) => {
    const payload = req.payload
    const runStart = runClock(req)
    const result: TaskSendDigests['output'] = {
      failed: 0,
      held: 0,
      managers: 0,
      quiet: 0,
      sectionsFailed: 0,
      sent: 0,
    }

    // Managers are staff — a bounded set — so the run reads them all, and
    // each one's paces in memory rather than querying inside the preferences
    // JSON, which no index reaches.
    const { docs } = await payload.find({
      collection: 'managers',
      depth: 0,
      // The two Atlas roles are derived from these joins, which an ordinary
      // read carries (`docs/rules/access.md`). `joins` stays default because
      // `virtualRoles` reads only whether `docs` is non-empty.
      overrideAccess: true,
      pagination: false,
      req,
      where: { type: { not_equals: 'inactive' } },
    })
    const queue = (docs as Manager[]).flatMap((manager) =>
      managerRoles(manager).map((role) => ({ manager, role, withMonthly: false })),
    )
    result.managers = new Set(queue.map(({ manager }) => manager)).size

    let reached = 0
    for (const { manager, role, withMonthly } of queue) {
      if (withMonthly && result.sent >= DAILY_DIGEST_BUDGET) break
      reached += 1
      try {
        let built = await buildDigest({ manager, req, role, runStart, withMonthly })
        // The month's sections join an email that is going out anyway. Alone, they go to the
        // back of the queue, behind everybody's news.
        if (built.held && built.email) {
          built = await buildDigest({ manager, req, role, runStart, withMonthly: true })
        } else if (built.held) {
          queue.push({ manager, role, withMonthly: true })
        }
        result.sectionsFailed += built.failed
        if (built.email) {
          // Send first, then advance: a send failure throws, leaving the
          // marks where they were so the whole window retries next run.
          // ⚠ Undelivered is not sent: its marks stay, so nothing counts as delivered.
          if (!(await sendDigest({ manager, payload, props: built.email }))) continue
          result.sent += 1
        } else if (!built.held) {
          result.quiet += 1
        }
        if (!built.advance.length) continue

        const marks = manager.digestWatermarks ?? {}
        const at = runStart.toISOString()
        const next: NonNullable<DigestWatermarks> = {
          ...marks,
          [role]: { ...marks[role], ...Object.fromEntries(built.advance.map((k) => [k, at])) },
        }
        // ⚠ `payload.db.updateOne`, never `update`: bookkeeping on someone
        // else's row, which must not run their hooks or re-validate legacy
        // data — and which `access.update: () => false` on the column
        // exists to stop the manager themselves doing.
        await payload.db.updateOne({
          collection: 'managers',
          data: { digestWatermarks: next },
          id: manager.id,
          req: undefined,
          returning: false,
        })
        // ⚠ Kept in step on the loaded row, so the next role merges into
        // these marks rather than writing its own over them.
        manager.digestWatermarks = next
      } catch (error) {
        result.failed += 1
        // Every later send would be refused too, and the adapter has reported this one.
        if (isQuotaError(error)) break
        capture({
          error,
          message: 'SendDigests: per-role failure — continuing',
          extra: { managerId: manager.id, role },
          logger: payload.logger,
        })
      }
    }
    result.held = queue.length - reached

    payload.logger.info({ msg: 'SendDigests complete', ...result })
    return { output: result }
  },
}
