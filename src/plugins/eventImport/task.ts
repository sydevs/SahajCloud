/**
 * The job that turns an import's rows into draft classes (`rows.ts`), then
 * writes the outcome onto the import.
 *
 * ⚠ **Only a miss or a refusal is about a row.** The geocoder being down, or
 * the target gone, fails the whole import with that sentence, keeping whatever
 * was already created so it can still be published or cleaned up.
 */

import type { ImportRun } from './run'
import type { PayloadRequest, TaskConfig } from 'payload'

import { ExpectedJobFailure } from '@/lib/jobs/expectedFailure'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/lib/utilities/relationId'
import type { Import } from '@/payload-types'
import { hydrateLocalizedRoles } from '@/plugins/access'

import { IMPORT_TASK } from './constants'
import { failImport, finishImport } from './finish'
import { cityIndex, loadTarget, stateIndex } from './regions'
import { importRows } from './rows'

export const importEventsTask: TaskConfig<'importEvents'> = {
  slug: IMPORT_TASK,
  label: 'Import Events',
  // A rerun would create every row again; a failed import is uploaded again.
  retries: 0,
  inputSchema: [{ name: 'importId', type: 'number', required: true }],
  handler: async ({ input, req }) => {
    const importId = Number(input.importId)
    const batch = (await req.payload.findByID({
      collection: 'imports',
      id: importId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
      req,
    })) as Import | null
    // Deleted while it waited for this job: a manager's choice, not a failure,
    // and no row is left to mark.
    if (!batch) throw new ExpectedJobFailure('The import was deleted before it ran.')
    let run: ImportRun | undefined
    try {
      const started = await startRun(req, batch)
      run = started.run
      await importRows(req, run, started.rows)
      await finishImport(req, run)
    } catch (error) {
      await failImport(req, importId, error, run)
      throw error
    }
    return { output: {} }
  },
}

async function startRun(req: PayloadRequest, batch: Import) {
  const target = await loadTarget(req, relationId(batch.targetRegion) ?? 0)
  if (!target) {
    throw new ExpectedJobFailure('The target region no longer exists. Start a new import.')
  }
  const uploaderId = relationId(batch.manager)
  const uploader =
    uploaderId === null
      ? null
      : await req.payload.findByID({
          collection: 'managers',
          id: uploaderId,
          depth: 0,
          overrideAccess: true,
          disableErrors: true,
          req,
        })
  if (!uploader || uploader.type === 'inactive') {
    throw new ExpectedJobFailure(
      'The manager who uploaded this import is no longer active. Start a new import.',
    )
  }
  const run: ImportRun = {
    importId: batch.id,
    target,
    // Their roles in every locale, as a signed-in request carries them: the
    // creates check the role the uploader holds in the import's locale.
    uploader: {
      ...uploader,
      collection: 'managers',
      roles: await hydrateLocalizedRoles(req.payload, uploader.id, localeIsolatedReq(req)),
    } as unknown as ImportRun['uploader'],
    locale: batch.uploadLocale ?? undefined,
    defaultLanguages: (batch.defaultLanguages ?? []) as string[],
    trustCoordinates: batch.trustCoordinates === true,
    created: [],
    skipped: [],
    cities: await cityIndex(req, target.id),
    states: await stateIndex(req, target),
    createdRegions: [],
  }
  return { run, rows: batch.rows ?? [] }
}
