#!/usr/bin/env node
/**
 * Give every Mapbox-identified region its own point (`latitude` / `longitude`) and its `name`
 * in every locale, every country and state its `isoCode`, and every place
 * but a venue its `bbox`: what the Regions `fillRegionPoint` and `fillName` hooks do on a
 * save, from one lookup per row.
 *
 * **A dry run unless `--apply` is passed.** A failed lookup, or a write the collection refuses,
 * is listed and skipped, never fatal; re-run to retry.
 *
 * Usage: `pnpm tsx scripts/backfill-region-points.ts [--apply] [--skip 1342]`.
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET, NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN.
 */
import type { LocalizedText } from '../src/lib/locales'

import { parseArgs } from 'node:util'

import { createLocalReq } from 'payload'

import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'
import {
  lookupRegionPlace,
  nameRegion,
  namedFromMapbox,
} from '../src/collections/Regions/placeNames'
import { circleBbox, withMinimumSide } from '../src/lib/geography/bbox'
import { isManualMapboxId } from '../src/lib/mapbox/manualLocation'

async function main(): Promise<void> {
  loadEnvFiles()
  const flags = parseArgs({
    options: {
      apply: { type: 'boolean' },
      // `--force` beside `--apply`, as `scripts/AGENTS.md` asks of any script
      // that changes state.
      force: { type: 'boolean' },
      // `--skip` leaves a region alone: Mapbox's answer is the wrong place's whenever a
      // region's `mapboxId` names another one. "North of England" carries England's id, so
      // it would take England's code and then England's outline.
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
    // Every locale's `name`, so `needsName` can tell a named region from one only its label names.
    locale: 'all',
    pagination: false,
    overrideAccess: true,
    select: {
      label: true,
      level: true,
      mapboxId: true,
      latitude: true,
      longitude: true,
      radius: true,
      isoCode: true,
      bbox: true,
      name: true,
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
  // ⚠ Written below the hooks, so the atlas sees a name only once the regions' cache TTL has run.
  // Unnamed is no locale holding a name but the label: such a row is asked again on every run,
  // which costs a request each and nothing more.
  const needsName = (region: (typeof docs)[number]) =>
    namedFromMapbox(region) &&
    Object.values((region.name ?? {}) as unknown as LocalizedText).every(
      (value) => !value || value === region.label,
    )
  const todo = docs.filter(
    (region) =>
      !skipped.has(region.id) &&
      typeof region.mapboxId === 'string' &&
      region.mapboxId !== '' &&
      (isManualMapboxId(region.mapboxId)
        ? needsBbox(region)
        : needsPoint(region) || needsCode(region) || needsBbox(region) || needsName(region)),
  )
  console.log(
    `${todo.length} of ${docs.length} regions need a point, a code, a box or a name.${apply ? '' : ' Dry run: pass --apply to store them.'}`,
  )

  const req = await createLocalReq({}, payload)
  let stored = 0
  const failures: Array<{ id: number; mapboxId: string; name: string; reason: string }> = []
  for (const region of todo) {
    const mapboxId = region.mapboxId as string
    const note = (reason: string) =>
      failures.push({ id: region.id, mapboxId, name: region.label ?? '', reason })
    const line = `${region.id} ${region.level} ${region.label}`
    // Memoized on `req`, so `nameRegion` reads its names from this same answer.
    const found = isManualMapboxId(mapboxId) ? null : await lookupRegionPlace(req, mapboxId)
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
    const names = needsName(region) ? found?.names : undefined
    if (Object.keys(data).length === 0 && !names) {
      console.log(`${line}: nothing to store`)
      continue
    }
    console.log(`${line}: ${JSON.stringify({ ...data, ...(names && { name: names }) })}`)
    try {
      // A point or a code goes through the Local API, so the write runs the collection's
      // hooks and the nested-docs resave. A box-only row is written below the hooks: nearly
      // every row needs one, and each would otherwise resave its subtree and purge the edge
      // cache. ⚠ So the atlas sees those boxes only once the regions' cache TTL has run.
      if (apply && throughHooks) {
        await payload.update({
          collection: 'regions',
          id: region.id,
          data,
          overrideAccess: true,
          depth: 0,
        })
      } else if (apply && Object.keys(data).length > 0) {
        await payload.db.updateOne({ collection: 'regions', id: region.id, data, returning: false })
      }
      if (apply && names) await nameRegion({ req, region })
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
