#!/usr/bin/env node
/**
 * Give every Mapbox-identified region its own point (`latitude` / `longitude`),
 * and every country and state its `isoCode`: the same lookup the Regions `fillRegionPoint`
 * hook runs on a save. The atlas places an online class at its city's point,
 * and outlines a country or state by its code.
 *
 * Walks every region whose `mapboxId` is a real id (not `manual…`) and whose
 * coordinates are empty, or that is a country or state with no code, asks Mapbox for each
 * id in turn, and prints what it would write. Manual regions are never touched,
 * and a place Mapbox gives no code keeps none.
 *
 * **A dry run unless `--apply` is passed.** `--apply` stores the points through
 * the Local API, so each write runs the collection's hooks and the nested-docs
 * resave. A failed lookup, or a write the collection refuses, is listed and
 * skipped, never fatal; re-run to retry.
 *
 * `--skip` leaves a region alone. Mapbox's answer is the wrong place's whenever a
 * region's `mapboxId` names another place: "North of England" carries England's
 * id, so it would take England's code and then England's outline.
 *
 * Usage:
 *   pnpm tsx scripts/backfill-region-points.ts            # dry run
 *   pnpm tsx scripts/backfill-region-points.ts --apply
 *   pnpm tsx scripts/backfill-region-points.ts --skip 1342
 *
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET, NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN.
 */
import { parseArgs } from 'node:util'

import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { lookupMapboxPoint } from '../src/lib/mapbox/geocoder'
import { isManualMapboxId } from '../src/lib/mapbox/manualLocation'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function main(): Promise<void> {
  loadEnvFiles()
  const flags = parseArgs({
    options: {
      apply: { type: 'boolean' },
      // `--force` beside `--apply`, as `scripts/AGENTS.md` asks of any script
      // that changes state.
      force: { type: 'boolean' },
      skip: { type: 'string', multiple: true },
    },
  }).values
  const apply = Boolean(flags.apply || flags.force)
  const skipped = new Set(
    (flags.skip ?? []).flatMap((value) => value.split(',')).map((id) => Number(id.trim())),
  )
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
    select: {
      name: true,
      level: true,
      mapboxId: true,
      latitude: true,
      longitude: true,
      isoCode: true,
    },
  })
  const needsPoint = (region: (typeof docs)[number]) =>
    region.latitude == null || region.longitude == null
  const needsCode = (region: (typeof docs)[number]) =>
    (region.level === 'country' || region.level === 'region') && !region.isoCode
  const todo = docs.filter(
    (region) =>
      !skipped.has(region.id) &&
      typeof region.mapboxId === 'string' &&
      region.mapboxId !== '' &&
      !isManualMapboxId(region.mapboxId) &&
      (needsPoint(region) || needsCode(region)),
  )
  console.log(
    `${todo.length} of ${docs.length} regions need a point or a code.${apply ? '' : ' Dry run: pass --apply to store them.'}`,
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
    const data = {
      ...(needsPoint(region) && { latitude: outcome.latitude, longitude: outcome.longitude }),
      ...(needsCode(region) && outcome.isoCode && { isoCode: outcome.isoCode }),
    }
    if (Object.keys(data).length === 0) {
      console.log(`${region.id} ${region.level} ${region.name}: Mapbox gives no code`)
      continue
    }
    console.log(`${region.id} ${region.level} ${region.name}: ${JSON.stringify(data)}`)
    try {
      if (apply) {
        await payload.update({
          collection: 'regions',
          id: region.id,
          data,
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

  console.log(
    `\n${apply ? 'Updated' : 'Would update'} ${stored} regions; ${failures.length} failed.`,
  )
  for (const failure of failures) {
    console.log(`  ${failure.id} ${failure.name} (${failure.mapboxId}): ${failure.reason}`)
  }
  exitAfterFlush(failures.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  exitAfterFlush(1)
})
