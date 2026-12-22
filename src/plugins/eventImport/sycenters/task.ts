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
    const report = await syncSyCenters({ req, api, dryRun: input?.dryRun === true })
    await sendReport(req, report)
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
async function sendReport(req: PayloadRequest, report: SyncReport): Promise<void> {
  try {
    const brand = getEmailBrand('sahaj-atlas')
    const subject = report.dryRun
      ? `SYCenters dry run: ${report.created.length} to add, ${report.updated.length} to update, ${report.trashed.length} to remove`
      : `SYCenters sync: ${report.created.length} added, ${report.updated.length} updated, ${report.trashed.length} removed`
    await req.payload.sendEmail({
      to: CONTACT_EMAIL,
      from: `${headerDisplayName(brand.productName)} <${MANAGER_EMAIL_FROM}>`,
      subject,
      ...(await renderEmail(
        createElement(SyCentersSyncEmail, {
          brand,
          dryRun: report.dryRun,
          created: report.created.length,
          updated: report.updated.length,
          restored: report.restored.length,
          trashed: report.trashed.length,
          unchanged: report.unchanged,
          adopted: report.adopted,
          deletedByHand: report.deletedByHand,
          managedState: report.managedState,
          newStates: report.createdRegions
            .filter(({ level }) => level === 'region')
            .map(({ name }) => name),
          newCities: report.createdRegions.filter(({ level }) => level === 'city').length,
          failed: report.failed,
          noLocation: report.noLocation,
          classesUrl: adminUrl(`/collections/events?where[syncSource][equals]=${SYNC_SOURCE}`),
        }),
      )),
    })
  } catch (error) {
    req.payload.logger.error({ err: error }, 'SYCenters sync report could not be sent')
  }
}
