import type { PayloadRequest, TaskConfig } from 'payload'

import { regionNames } from '@/lib/atlas/regionNames'
import { revalidateAtlasSidebar } from '@/lib/atlasSidebar/cache'
import { writeRegionNames } from '@/lib/atomicWrites/writeRegionNames'
import { ExpectedJobFailure } from '@/lib/jobs/expectedFailure'
import { isValidLocale, type LocaleCode, type LocalizedText } from '@/lib/locales'
import { lookupPlaceNames } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import type { Region } from '@/payload-types'

/**
 * Name a region in every locale (`regionNames`), from Mapbox's names for its place.
 *
 * Queued by `queueRegionNameLocalization` when a region is created, gets a new place, or is
 * renamed in English, and by the backfill script. A venue's name is a person's, and a manual
 * place has no Mapbox names, so both are copied into every locale.
 *
 * ⚠ **Written below the collection's hooks** (`writeRegionNames` says why), and guarded on the
 * `mapboxId` it looked up, so a place picked meanwhile wins.
 */
export const LocalizeRegionName: TaskConfig<'localizeRegionName'> = {
  slug: 'localizeRegionName',
  label: 'Localize Region Name',
  retries: 2,
  inputSchema: [
    { name: 'regionId', type: 'number', required: true },
    { name: 'sourceLocale', type: 'text', required: true },
  ],
  outputSchema: [{ name: 'outcome', type: 'text', required: true }],
  handler: async ({ input, req }) => {
    const outcome = await localizeRegionName({
      req,
      regionId: Number(input.regionId),
      sourceLocale: isValidLocale(input.sourceLocale) ? input.sourceLocale : 'en',
    })
    return { output: { outcome } }
  },
}

/** The task's work, apart from its row, so the backfill script runs it too. */
export async function localizeRegionName(args: {
  req: PayloadRequest
  regionId: number
  sourceLocale: LocaleCode
  lookup?: typeof lookupPlaceNames
}): Promise<'localized' | 'copied' | 'skipped' | 'moved'> {
  const { req, regionId, sourceLocale, lookup = lookupPlaceNames } = args
  const payload = req.payload

  const region = (await payload.findByID({
    collection: 'regions',
    id: regionId,
    locale: 'all',
    depth: 0,
    select: { name: true, level: true, mapboxId: true },
    overrideAccess: true,
    disableErrors: true,
    req: localeIsolatedReq(req),
  })) as Pick<Region, 'id' | 'level' | 'mapboxId'> | null
  if (!region?.mapboxId) return 'skipped'

  const stored = (region as unknown as { name?: LocalizedText | null }).name
  const source = stored?.[sourceLocale]?.trim() || stored?.en?.trim()
  if (!source) return 'skipped'

  let found: Record<string, string> | undefined
  let unconfigured = false
  if (region.level !== 'venue' && !isManualMapboxId(region.mapboxId)) {
    const answer = await lookup(region.mapboxId)
    if (answer.status === 'found') found = answer.names
    else if (answer.status === 'unavailable') {
      throw new Error(`Mapbox did not answer for region ${regionId}.`)
    } else if (answer.status === 'unconfigured') unconfigured = true
    // A miss or a refusal is final: the source names the region in every locale.
  }

  const landed = await writeRegionNames({
    payload,
    id: regionId,
    names: regionNames({ sourceLocale, source, found }),
    mapboxId: region.mapboxId,
    req,
  })
  if (!landed) return 'moved'
  revalidateAtlasSidebar()

  // After the write, so a region created without a token still has a name in every locale.
  if (unconfigured) {
    throw new ExpectedJobFailure('No Mapbox token is configured, so the region keeps its name.')
  }
  return found ? 'localized' : 'copied'
}
