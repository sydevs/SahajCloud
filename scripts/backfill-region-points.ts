#!/usr/bin/env node
/**
 * Give every Mapbox-identified region its own point (`latitude` / `longitude`),
 * every country and state its `isoCode`, and every place but a venue its `bbox`: the same
 * lookup the Regions `fillRegionPoint` hook runs on a save. The atlas places an online class
 * at its city's point, outlines a country or state by its code, and narrows its place search
 * to a page's box.
 *
 * Walks every region whose `mapboxId` is a real id (not `manual…`) and whose
 * coordinates are empty, that is a country or state with no code, or that has no box, asks
 * Mapbox for each id in turn, and prints what it would write. A manual region takes only its
 * box, computed from its circle with no request. A place Mapbox gives no code or box keeps none.
 *
 * **A dry run unless `--apply` is passed.** `--apply` stores a point or a code through
 * the Local API, so each write runs the collection's hooks and the nested-docs
 * resave. A row needing only its box is written below the hooks instead: nothing derives
 * from the box, so a resave of the subtree would buy nothing. ⚠ That write purges no edge
 * cache, so the atlas sees the boxes once the regions' cache TTL has run. A failed lookup,
 * or a write the collection refuses, is listed and skipped, never fatal; re-run to retry.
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
import type { Region } from '@/payload-types'

import { lookupMapboxPoint } from '../src/lib/mapbox/geocoder'
import { circleBbox, isManualMapboxId } from '../src/lib/mapbox/manualLocation'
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
      radius: true,
      isoCode: true,
      bbox: true,
    },
  })
  const needsPoint = (region: (typeof docs)[number]) =>
    region.latitude == null || region.longitude == null
  const needsCode = (region: (typeof docs)[number]) =>
    (region.level === 'country' || region.level === 'region') && !region.isoCode
  const needsBbox = (region: (typeof docs)[number]) => region.level !== 'venue' && !region.bbox
  const todo = docs.filter(
    (region) =>
      !skipped.has(region.id) &&
      typeof region.mapboxId === 'string' &&
      region.mapboxId !== '' &&
      (isManualMapboxId(region.mapboxId)
        ? needsBbox(region)
        : needsPoint(region) || needsCode(region) || needsBbox(region)),
  )
  console.log(
    `${todo.length} of ${docs.length} regions need a point, a code or a box.${apply ? '' : ' Dry run: pass --apply to store them.'}`,
  )

  let stored = 0
  const failures: Array<{ id: number; mapboxId: string; name: string; reason: string }> = []
  for (const region of todo) {
    const mapboxId = region.mapboxId as string
    const note = (reason: string) =>
      failures.push({ id: region.id, mapboxId, name: region.name ?? '', reason })
    const label = `${region.id} ${region.level} ${region.name}`
    let data: Partial<Pick<Region, 'latitude' | 'longitude' | 'isoCode' | 'bbox'>>
    if (isManualMapboxId(mapboxId)) {
      const bbox = circleBbox(region.latitude, region.longitude, region.radius)
      if (!bbox) {
        console.log(`${label}: no circle to box`)
        continue
      }
      data = { bbox }
    } else {
      const outcome = await lookupMapboxPoint(mapboxId)
      if (outcome.status !== 'found') {
        note(outcome.status)
        continue
      }
      data = {
        ...(needsPoint(region) && { latitude: outcome.latitude, longitude: outcome.longitude }),
        ...(needsCode(region) && outcome.isoCode && { isoCode: outcome.isoCode }),
        ...(needsBbox(region) && outcome.bbox && { bbox: outcome.bbox }),
      }
    }
    if (Object.keys(data).length === 0) {
      console.log(`${label}: Mapbox gives no code or box`)
      continue
    }
    console.log(`${label}: ${JSON.stringify(data)}`)
    try {
      if (apply && Object.keys(data).every((key) => key === 'bbox')) {
        await payload.db.updateOne({ collection: 'regions', id: region.id, data, returning: false })
      } else if (apply) {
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
