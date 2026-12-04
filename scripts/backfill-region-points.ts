#!/usr/bin/env node
/**
 * Give every Mapbox-identified region its own point (`latitude` / `longitude`),
 * the same lookup the Regions `fillRegionPoint` hook runs on a save. The atlas
 * places an online class at its city's point.
 *
 * Walks every region whose `mapboxId` is a real id (not `manual…`) and whose
 * coordinates are empty, asks Mapbox for each id in turn, and prints what it
 * would write. Manual regions are never touched.
 *
 * **A dry run unless `--apply` is passed.** `--apply` stores the points through
 * the Local API, so each write runs the collection's hooks and the nested-docs
 * resave. A failed lookup, or a write the collection refuses, is listed and
 * skipped, never fatal; re-run to retry.
 *
 * Usage:
 *   pnpm tsx scripts/backfill-region-points.ts            # dry run
 *   pnpm tsx scripts/backfill-region-points.ts --apply
 *
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET, NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN.
 */
import dotenv from 'dotenv'

import { lookupMapboxPoint } from '../src/lib/mapbox/geocoder'
import { isManualMapboxId } from '../src/lib/mapbox/manualLocation'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function main(): Promise<void> {
  dotenv.config({ path: ['.env.local', '.env'], quiet: true })
  // `--force` beside `--apply`, as `scripts/AGENTS.md` asks of any script that
  // changes state.
  const apply = process.argv.includes('--apply') || process.argv.includes('--force')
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
    select: { name: true, level: true, mapboxId: true, latitude: true, longitude: true },
  })
  const todo = docs.filter(
    (region) =>
      typeof region.mapboxId === 'string' &&
      region.mapboxId !== '' &&
      !isManualMapboxId(region.mapboxId) &&
      (region.latitude == null || region.longitude == null),
  )
  console.log(
    `${todo.length} of ${docs.length} regions need a point.${apply ? '' : ' Dry run: pass --apply to store them.'}`,
  )

  let stored = 0
  const failures: Array<{ id: number; mapboxId: string; name: string; reason: string }> = []
  for (const region of todo) {
    const mapboxId = region.mapboxId as string
    const note = (reason: string) =>
      failures.push({ id: region.id, mapboxId, name: region.name ?? '', reason })
    const outcome = await lookupMapboxPoint(mapboxId)
    if (outcome.status !== 'found') {
      note(outcome.status)
      continue
    }
    console.log(
      `${region.id} ${region.level} ${region.name}: ${outcome.latitude}, ${outcome.longitude}`,
    )
    try {
      if (apply) {
        await payload.update({
          collection: 'regions',
          id: region.id,
          data: { latitude: outcome.latitude, longitude: outcome.longitude },
          overrideAccess: true,
          depth: 0,
        })
      }
      stored++
    } catch (error) {
      // A throw here would reach `main().catch` with rows already written and
      // no summary printed, losing the list this run exists to produce.
      note(`refused: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  console.log(`\n${apply ? 'Stored' : 'Would store'} ${stored} points; ${failures.length} failed.`)
  for (const failure of failures) {
    console.log(`  ${failure.id} ${failure.name} (${failure.mapboxId}): ${failure.reason}`)
  }
  exitAfterFlush(failures.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  exitAfterFlush(1)
})
