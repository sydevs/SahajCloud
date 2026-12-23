/**
 * The monthly SYCenters sync (`sync.ts`), and the report it emails the support
 * inbox.
 *
 * To run one now, queue `syncSyCenters` from the admin Jobs page, with
 * `dryRun` to read everything and write nothing: the report then says what a
 * real run would change.
 */

import type { SyncReport } from './sync'
import type { PayloadRequest, TaskConfig } from 'payload'

import { createElement } from 'react'

import { SyCentersSyncEmail } from '@/emails/SyCentersSyncEmail'
import { CONTACT_EMAIL } from '@/lib/contact'
import { ExpectedJobFailure } from '@/lib/jobs/expectedFailure'
import { adminUrl } from '@/lib/utilities/adminUrl'
import { headerDisplayName } from '@/lib/utilities/emailSafeText'
import { getEmailBrand, MANAGER_EMAIL_FROM, renderEmail } from '@/plugins/email'
import { isProductionDeployment } from '@/plugins/storage/previewIsolation'

import { syCentersApi } from './api'
import { SYNC_SOURCE } from './eventData'
import { syncSyCenters } from './sync'

export const syncSyCentersTask: TaskConfig<'syncSyCenters'> = {
  slug: 'syncSyCenters',
  label: 'Sync SYCenters classes',
  // Each centre is its own write, and a rerun skips what is already in step.
  retries: 1,
  inputSchema: [{ name: 'dryRun', type: 'checkbox' }],
  outputSchema: [{ name: 'report', type: 'json' }],
  schedule: [{ cron: '0 4 1 * *', queue: 'monthly' }],
  handler: async ({ input, req }) => {
    const api = syCentersApi()
    if (!api) {
      const message = 'SYCENTERS_APP_ID and SYCENTERS_ACCESS_TOKEN are not set'
      // A missing key alerts in production, and is an answer where nothing sets one.
      throw isProductionDeployment() ? new Error(message) : new ExpectedJobFailure(message)
    }
    const startedAt = new Date().toISOString()
    const report = await syncSyCenters({ req, api, dryRun: input?.dryRun === true })
    await sendReport(req, report, { startedAt, finishedAt: new Date().toISOString() })
    req.payload.logger.info(
      {
        dryRun: report.dryRun,
        created: report.created.length,
        updated: report.updated.length,
        restored: report.restored.length,
        trashed: report.trashed.length,
        failed: report.failed.length,
      },
      'SYCenters sync finished',
    )
    return { output: { report } }
  },
}

/** One email to the support inbox. A failure is logged, never thrown: the run's writes stand. */
async function sendReport(req: PayloadRequest, report: SyncReport, ran: RunWindow): Promise<void> {
  try {
    const brand = getEmailBrand('sahaj-atlas')
    await req.payload.sendEmail({
      to: CONTACT_EMAIL,
      from: `${headerDisplayName(brand.productName)} <${MANAGER_EMAIL_FROM}>`,
      subject: reportSubject(report),
      ...(await renderEmail(
        createElement(SyCentersSyncEmail, {
          brand,
          dryRun: report.dryRun,
          added: report.created.length,
          updated: report.updated.length,
          restored: report.restored.length,
          removed: countByReason(report.trashed),
          upToDate: report.unchanged,
          adopted: report.adopted,
          deletedByHand: report.deletedByHand,
          managedState: report.managedState,
          newStates: report.createdRegions
            .filter(({ level }) => level === 'region')
            .map(({ name }) => name),
          newCities: report.createdRegions
            .filter(({ level }) => level === 'city')
            .map(({ name }) => name),
          failed: report.failed,
          noLocation: report.noLocation,
          classesUrl: syncedClassesUrl({}),
          listUrls: listUrls(report, ran),
        }),
      )),
    })
  } catch (error) {
    req.payload.logger.error({ err: error }, 'SYCenters sync report could not be sent')
  }
}

interface RunWindow {
  startedAt: string
  finishedAt: string
}

/** The admin's events list, narrowed to synced classes and then to `where`. */
function syncedClassesUrl(where: Record<string, string>): string {
  const query = new URLSearchParams({ 'where[syncSource][equals]': SYNC_SOURCE, ...where })
  return adminUrl(`/collections/events?${query}`)
}

/**
 * Added classes by when they were created, which nothing changes later. Updated and restored ones
 * by id: `updatedAt` moves with every later edit, the address job's right after this run included.
 */
function listUrls(report: SyncReport, ran: RunWindow) {
  const byId = (lines: SyncReport['updated']) => {
    const ids = lines.flatMap(({ eventId }) => eventId ?? [])
    return ids.length ? syncedClassesUrl({ 'where[id][in]': ids.join(',') }) : undefined
  }
  if (report.dryRun) return { updated: byId(report.updated) }
  return {
    added: report.created.length
      ? syncedClassesUrl({
          'where[createdAt][greater_than_equal]': ran.startedAt,
          'where[createdAt][less_than_equal]': ran.finishedAt,
        })
      : undefined,
    updated: byId(report.updated),
    restored: byId(report.restored),
  }
}

/** Each outcome that happened, so the inbox line alone says whether to open the email. */
function reportSubject(report: SyncReport): string {
  const outcomes: [count: number, done: string, todo: string][] = [
    [report.created.length, 'added', 'to add'],
    [report.updated.length, 'updated', 'to update'],
    [report.restored.length, 'restored', 'to restore'],
    [report.trashed.length, 'removed', 'to remove'],
    [report.failed.length + report.noLocation.length, 'not synced', 'not synced'],
  ]
  const named = outcomes
    .filter(([count]) => count > 0)
    .map(([count, done, todo]) => `${count} ${report.dryRun ? todo : done}`)
  return `SYCenters ${report.dryRun ? 'dry run' : 'sync'}: ${named.join(', ') || 'no changes'}`
}

/** Removed classes counted by why, in the order the run first met each reason. */
function countByReason(removed: SyncReport['trashed']): { reason: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const { reason = '' } of removed) counts.set(reason, (counts.get(reason) ?? 0) + 1)
  return [...counts].map(([reason, count]) => ({ reason, count }))
}
