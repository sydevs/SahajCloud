#!/usr/bin/env node
/**
 * Give every region its name on the atlas in every locale, as a save giving a region its place
 * does (`nameRegion`): run once over the regions that predate it.
 *
 * Lists the regions it would touch and the Mapbox requests that costs. **A dry run unless
 * `--apply` is passed**, and the dry run asks Mapbox nothing. A venue, a manual place and a
 * region already named are left alone, so a re-run retries only the rest.
 *
 * Usage: `pnpm tsx scripts/localize-region-names.ts [--apply]`.
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET, NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN.
 */
import { parseArgs } from 'node:util'

import { createLocalReq } from 'payload'

import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { nameRegion, namedFromMapbox } from '../src/collections/Regions/nameRegion'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function main(): Promise<void> {
  loadEnvFiles()
  const apply = Boolean(parseArgs({ options: { apply: { type: 'boolean' } } }).values.apply)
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
    locale: 'en',
    fallbackLocale: false,
    select: { level: true, mapboxId: true, placeName: true },
  })
  const pending = docs.filter((region) => namedFromMapbox(region) && !region.placeName)
  console.log(
    `${pending.length} regions to name from Mapbox, one request each; ${docs.length - pending.length} left as they are.`,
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
    try {
      const outcome = await nameRegion({ req, region })
      tally[outcome] = (tally[outcome] ?? 0) + 1
      console.log(`${region.id}: ${outcome}`)
      if (outcome !== 'named') failures.push(`${region.id}: Mapbox gave no name (${outcome})`)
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
