#!/usr/bin/env node
/**
 * Name every region in every locale, as a save giving a region its place does (`nameRegion`):
 * run once over the regions that predate it. The English name each region holds is kept, and
 * named elsewhere.
 *
 * Lists the regions it would touch and the Mapbox requests that costs. **A dry run unless
 * `--apply` is passed**, and the dry run asks Mapbox nothing. A region already named per locale
 * is left alone, so a re-run retries only the rest; `--from` resumes at an id.
 *
 * Usage: `pnpm tsx scripts/localize-region-names.ts [--apply] [--from 1234]`.
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET, NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN.
 */
import { parseArgs } from 'node:util'

import { createLocalReq } from 'payload'

import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { nameRegion } from '../src/collections/Regions/nameRegion'
import { isManualMapboxId } from '../src/lib/mapbox/manualLocation'
import { namedPerLocale } from './lib/namedPerLocale'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function main(): Promise<void> {
  loadEnvFiles()
  const flags = parseArgs({
    options: {
      apply: { type: 'boolean' },
      // `--force` beside `--apply`, as `scripts/AGENTS.md` asks of any script
      // that changes state.
      force: { type: 'boolean' },
      from: { type: 'string' },
    },
  }).values
  const apply = Boolean(flags.apply || flags.force)
  const from = Number(flags.from ?? 0)
  if (!process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN) {
    console.error('NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN is not set; nothing can be looked up.')
    exitAfterFlush(1)
    return
  }

  const payload = await loadPayloadWithoutSchemaChanges()
  const { docs } = await payload.find({
    collection: 'regions',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    sort: 'id',
    locale: 'all',
    where: { id: { greater_than_equal: from } },
    select: { name: true, level: true, mapboxId: true },
  })
  const pending = docs.filter((region) => !namedPerLocale(region.name))

  // A venue's name is a person's, and a manual place has no Mapbox names: both are copied.
  const looked = pending.filter(
    (region) => region.level !== 'venue' && !isManualMapboxId(region.mapboxId),
  ).length
  console.log(
    `${pending.length} regions to name (${docs.length - pending.length} already named per locale); ${looked} from Mapbox, one request each; ${pending.length - looked} copied.`,
  )
  if (!apply) {
    console.log('Dry run: nothing written. Pass --apply to write.')
    exitAfterFlush(0)
    return
  }

  const req = await createLocalReq({}, payload)
  const failures: string[] = []
  const tally: Record<string, number> = {}
  for (const region of pending) {
    const source = (region.name as unknown as Record<string, string | null> | null)?.en
    try {
      if (!source) throw new Error('it has no English name')
      const outcome = await nameRegion({ req, region, sourceLocale: 'en', source })
      tally[outcome] = (tally[outcome] ?? 0) + 1
      console.log(`${region.id}: ${outcome}`)
      if (outcome === 'unanswered') failures.push(`${region.id}: Mapbox did not answer`)
    } catch (error) {
      failures.push(`${region.id}: ${error instanceof Error ? error.message : String(error)}`)
      console.error(`${region.id}: failed`)
    }
  }

  console.log(JSON.stringify(tally))
  if (failures.length > 0) console.error(`Not named, re-run to retry:\n${failures.join('\n')}`)
  exitAfterFlush(failures.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  exitAfterFlush(1)
})
