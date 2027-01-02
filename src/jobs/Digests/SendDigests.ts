import type { Payload, PayloadRequest, TaskConfig } from 'payload'

import { createElement } from 'react'

import { DigestEmail, type DigestEmailProps } from '@/emails/DigestEmail'
import { runClock } from '@/lib/jobs/runClock'
import { pickChannel } from '@/lib/notifications'
import { type ManagerRole, managerRoles } from '@/lib/notifications/managerRoles'
import { headerDisplayName, stripNewlines } from '@/lib/utilities/emailSafeText'
import type { DigestWatermarks, Manager, TaskSendDigests } from '@/payload-types'
import { getEmailBrand, MANAGER_EMAIL_FROM, renderEmail } from '@/plugins/email'
import { isQuotaError } from '@/plugins/email/resendAdapter'
import { capture } from '@/plugins/sentry/capture'

import { buildDigest } from './buildDigest'

const PAGINATION_LIMIT = 200

/**
 * How many digests one run may send before the month's wait for tomorrow.
 *
 * The mail provider's free plan allows 100 emails a day, and the rest is for sign-in links
 * and sign-up mail. ⚠ **News is never held**: it counts here, but a sign-up waiting out a
 * backlog would outlast its window. Raise this with the plan.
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

/** Every active manager, a page at a time. */
async function* activeManagers(req: PayloadRequest): AsyncGenerator<Manager> {
  // Managers are staff — a bounded set — so the run scans them and reads
  // each one's paces in memory rather than querying inside the preferences
  // JSON, which no index reaches.
  let page = 1
  let hasNextPage = true
  while (hasNextPage) {
    const batch = await req.payload.find({
      collection: 'managers',
      depth: 0,
      // The two Atlas roles are derived from these joins, which an ordinary
      // read carries (`docs/rules/access.md`). `joins` stays default because
      // `virtualRoles` reads only whether `docs` is non-empty.
      limit: PAGINATION_LIMIT,
      overrideAccess: true,
      page,
      req,
      where: { type: { not_equals: 'inactive' } },
    })
    yield* batch.docs as Manager[]
    hasNextPage = batch.hasNextPage
    page++
  }
}

/** Record what a role's email covered, so the next run starts from here. */
async function advanceWatermarks(args: {
  keys: string[]
  manager: Manager
  payload: Payload
  role: ManagerRole
  runStart: Date
}): Promise<void> {
  const { keys, manager, payload, role, runStart } = args
  if (!keys.length) return

  const marks = manager.digestWatermarks ?? {}
  const at = runStart.toISOString()
  const next: NonNullable<DigestWatermarks> = {
    ...marks,
    [role]: { ...marks[role], ...Object.fromEntries(keys.map((key) => [key, at])) },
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
  })
  // ⚠ Kept in step on the loaded row, so the next role merges into
  // these marks rather than writing its own over them.
  manager.digestWatermarks = next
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
 * ⚠ **News first, then the month's digests, `DAILY_DIGEST_BUDGET` at most.** On 2027-01-01
 * all 674 went out at once, spent the mail provider's daily quota, and blocked every sign-in
 * link until midnight. What the budget holds back is still due tomorrow (`isDue`).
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
    /** What ended the run early, leaving the rest for tomorrow: `budget` or `quota`. */
    { name: 'stoppedBy', type: 'text' },
  ],
  schedule: [{ cron: '0 7 * * *', queue: 'nightly' }],
  handler: async ({ req }) => {
    const payload = req.payload
    const runStart = runClock(req)
    const result: TaskSendDigests['output'] = {
      failed: 0,
      managers: 0,
      quiet: 0,
      sectionsFailed: 0,
      sent: 0,
    }

    for (const pass of ['news', 'monthly'] as const) {
      for await (const manager of activeManagers(req)) {
        const roles = managerRoles(manager)
        if (!roles.length) continue
        if (pass === 'news') result.managers += 1

        for (const role of roles) {
          const hasRoom = result.sent < DAILY_DIGEST_BUDGET
          if (pass === 'monthly' && !hasRoom) {
            result.stoppedBy = 'budget'
            break
          }
          try {
            const build = (withMonthly: boolean) =>
              buildDigest({ manager, req, role, runStart, withMonthly })
            let built = await build(pass === 'monthly')
            // An email going out anyway carries the month's sections too, rather than
            // a second one following it.
            if (pass === 'news' && built.email && hasRoom) built = await build(true)
            result.sectionsFailed += built.failed

            if (built.email) {
              // Send first, then advance: a send failure throws, leaving the
              // marks where they were so the whole window retries next run.
              // ⚠ Undelivered is not sent: its marks stay, so nothing counts as delivered.
              if (!(await sendDigest({ manager, payload, props: built.email }))) continue
              result.sent += 1
            } else if (pass === 'news') {
              result.quiet += 1
            }
            await advanceWatermarks({ keys: built.advance, manager, payload, role, runStart })
          } catch (error) {
            result.failed += 1
            // Every later send would be refused too, and the adapter has reported this one.
            if (isQuotaError(error)) {
              result.stoppedBy = 'quota'
              break
            }
            capture({
              error,
              message: 'SendDigests: per-role failure — continuing',
              extra: { managerId: manager.id, role },
              logger: payload.logger,
            })
          }
        }
        if (result.stoppedBy) break
      }
      if (result.stoppedBy) break
    }

    payload.logger.info({ msg: 'SendDigests complete', ...result })
    return { output: result }
  },
}
