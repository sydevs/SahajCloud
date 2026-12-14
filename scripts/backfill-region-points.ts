#!/usr/bin/env node
/**
 * Give every Mapbox-identified region its own point (`latitude` / `longitude`),
 * every country and state its `isoCode`, and every place but a venue its `bbox`: the same
 * lookup the Regions `fillRegionPoint` hook runs on a save. The atlas places an online class
 * at its city's point, outlines a country or state by its code, and narrows its place search
 * to a page's box.
 *
 * Walks every region whose coordinates are empty, that is a country or state with no code,
 * or that has no box or one under 1 km a side, asks
 * Mapbox for each id in turn, and prints what it would write. A manual region takes only its
 * box, computed from its circle with no request. A place Mapbox gives no code or box keeps none.
 *
 * **A dry run unless `--apply` is passed.** `--apply` stores a point or a code through
 * the Local API, so each write runs the collection's hooks and the nested-docs
 * resave. A row needing only its box is written below the hooks instead: nearly every row
 * needs one, and through the hooks each would resave its subtree and purge the edge cache.
 * ⚠ So the atlas sees those boxes once the regions' cache TTL has run. A failed lookup,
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

import { circleBbox, withMinimumSide } from '../src/collections/Regions/regionBbox'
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
    await exitAfterFlush(1)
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
  // An undersized box is one stored before the 1 km minimum. Compared by value:
  // withMinimumSide promises the same box back, never the same array, so a
  // reference compare would ask Mapbox for every region and rewrite every box.
  const needsBbox = (region: (typeof docs)[number]) =>
    region.level !== 'venue' &&
    (!region.bbox || withMinimumSide(region.bbox)?.join() !== region.bbox.join())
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
    const found = isManualMapboxId(mapboxId) ? null : await lookupMapboxPoint(mapboxId)
    if (found && found.status !== 'found') {
      note(found.status)
      continue
    }
    const hooked = found
      ? {
          ...(needsPoint(region) && { latitude: found.latitude, longitude: found.longitude }),
          ...(needsCode(region) && found.isoCode && { isoCode: found.isoCode }),
        }
      : {}
    const throughHooks = Object.keys(hooked).length > 0
    const bbox = found
      ? withMinimumSide(found.bbox)
      : circleBbox(region.latitude, region.longitude, region.radius)
    const data = { ...hooked, ...(needsBbox(region) && bbox && { bbox }) }
    if (Object.keys(data).length === 0) {
      console.log(`${label}: nothing to store`)
      continue
    }
    console.log(`${label}: ${JSON.stringify(data)}`)
    try {
      if (apply && throughHooks) {
        await payload.update({
          collection: 'regions',
          id: region.id,
          data,
          overrideAccess: true,
          depth: 0,
        })
      } else if (apply) {
        await payload.db.updateOne({ collection: 'regions', id: region.id, data, returning: false })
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
  await exitAfterFlush(failures.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  exitAfterFlush(1)
})
