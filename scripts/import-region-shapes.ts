#!/usr/bin/env node
/**
 * Store a real outline on every country and state: `regions.shape`, a bare GeoJSON Polygon or
 * MultiPolygon the Sahaj Atlas map outlines and frames. The outlines come from Natural Earth
 * (public domain) 10m admin-0 and admin-1 files, matched to each region by ISO code (a country)
 * or by name, then by NE's own grouping, then by `RECIPES` (a state, see
 * `scripts/lib/regionShapeMatch.ts`), dissolved when a state is several NE parts, and simplified
 * to a few tens of KB.
 *
 * **A dry run unless `--write`.** It prints, per region, how it matched, how many NE features
 * and polygons it holds and its size, and writes nothing. A region that already has a shape is
 * skipped unless `--force`.
 *
 * ⚠ **A write sets the column through the database adapter, below the collection's hooks.** A
 * Local API save would cascade: `nestedDocsPlugin` resaves every descendant of the region it saves,
 * each running its own hooks (the point lookup, the sidebar and edge-cache purges), so one country
 * would be a write per state, city and venue beneath it, for a column none of them derive anything
 * from. The shape is built here, so the field's validator is not needed to vouch for it. An edge
 * cache still holding the region expires within its TTL. ⚠ A write that does not return within
 * `--timeout-ms` ends the run (exit 2), and a re-run carries on, since a region with a shape is
 * skipped.
 *
 * Usage:
 *   pnpm tsx scripts/import-region-shapes.ts --adm0 <ne adm0.geojson> --adm1 <ne adm1.geojson>
 *   pnpm tsx scripts/import-region-shapes.ts --adm0 … --adm1 … --write [--force] [--only <slug,…>]
 *   pnpm tsx scripts/import-region-shapes.ts --adm0 … --adm1 … --from-json <regions.json> [--out <shapes.json>]
 *
 * `--from-json` reads the regions from a REST dump (`{ docs: [{ id, slug, name, level, parent }] }`)
 * instead of the database, boots nothing, and never writes. `--out` saves the built shapes,
 * keyed `<country>/<region>`, to a file for inspection.
 *
 * Env vars required (not with --from-json): DATABASE_URL, PAYLOAD_SECRET.
 */
import dotenv from 'dotenv'
import { readFileSync, writeFileSync } from 'node:fs'

import type { RegionShape } from '../src/collections/Regions/regionShape'
import type { NeFeature, RegionRow, RegionSubject, ShapeMatch } from './lib/regionShapeMatch'

import type { Area } from './lib/regionShapeGeometry'
import { buildShape } from './lib/regionShapeGeometry'
import { matchCountry, matchRegion, subjectsFromRegions } from './lib/regionShapeMatch'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

type NeArea = Area & NeFeature

interface Options {
  adm0: string
  adm1: string
  force: boolean
  fromJson?: string
  only?: Set<string>
  out?: string
  timeoutMs: number
  write: boolean
}

function parseArgs(argv: string[]): Options {
  const value = (flag: string): string | undefined => {
    const at = argv.indexOf(flag)
    return at >= 0 ? argv[at + 1] : undefined
  }
  const adm0 = value('--adm0')
  const adm1 = value('--adm1')
  if (!adm0 || !adm1) {
    throw new Error('Pass --adm0 <Natural Earth admin-0 geojson> and --adm1 <admin-1 geojson>.')
  }
  const only = value('--only')
  return {
    adm0,
    adm1,
    force: argv.includes('--force'),
    fromJson: value('--from-json'),
    out: value('--out'),
    only: only ? new Set(only.split(',').map((slug) => slug.trim())) : undefined,
    timeoutMs: Number(value('--timeout-ms') ?? 120_000),
    write: argv.includes('--write') && value('--from-json') === undefined,
  }
}

const readFeatures = (path: string): NeArea[] =>
  (JSON.parse(readFileSync(path, 'utf8')) as { features: NeArea[] }).features

/**
 * Ends the process when `work` outlives `ms`. ⚠ An awaited write that hangs would otherwise keep
 * the run, and the connection it holds, open for ever.
 */
async function withWatchdog<T>(label: string, ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const watchdog = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      console.error(`\n${label} did not finish within ${ms} ms; stopping. Re-run to carry on.`)
      exitAfterFlush(2)
      reject(new Error(`${label} timed out`))
    }, ms)
  })
  try {
    return await Promise.race([work, watchdog])
  } finally {
    clearTimeout(timer)
  }
}

interface Row {
  built: ReturnType<typeof buildShape>
  existing: boolean
  match: ShapeMatch<NeArea>
  subject: RegionSubject
}

const kb = (bytes: number) => (bytes / 1024).toFixed(1).padStart(6)

async function loadRows(options: Options): Promise<{
  rows: RegionRow[]
  existing: Set<number>
  payload?: Awaited<ReturnType<typeof loadPayloadWithoutSchemaChanges>>
}> {
  if (options.fromJson) {
    const dump = JSON.parse(readFileSync(options.fromJson, 'utf8')) as
      { docs: RegionRow[] } | RegionRow[]
    return { rows: Array.isArray(dump) ? dump : dump.docs, existing: new Set() }
  }
  const payload = await withWatchdog(
    'Booting Payload',
    options.timeoutMs,
    loadPayloadWithoutSchemaChanges(),
  )
  const { docs } = await payload.find({
    collection: 'regions',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    where: { level: { in: ['country', 'region'] } },
    select: { name: true, slug: true, level: true, parent: true, shape: true },
  })
  const existing = new Set(docs.filter((doc) => doc.shape != null).map((doc) => doc.id))
  return { rows: docs as RegionRow[], existing, payload }
}

async function main(): Promise<void> {
  dotenv.config({ path: ['.env.local', '.env'] })
  const options = parseArgs(process.argv.slice(2))
  const admin0 = readFeatures(options.adm0)
  const admin1 = readFeatures(options.adm1)

  const { rows: regionRows, existing, payload } = await loadRows(options)
  const subjects = subjectsFromRegions(regionRows).filter(
    (subject) => !options.only || options.only.has(subject.slug),
  )

  const plan: Row[] = subjects.map((subject) => {
    const match =
      subject.level === 'country'
        ? matchCountry(subject.slug, admin0)
        : matchRegion(subject, admin0, admin1)
    return {
      subject,
      match,
      built: match.features.length > 0 ? buildShape(match.features, subject.level) : null,
      existing: existing.has(subject.id),
    }
  })

  for (const { subject, match, built, existing: has } of plan) {
    const skip = has && !options.force ? '  [has a shape: skipped]' : ''
    console.log(
      [
        subject.level.padEnd(7),
        `${subject.countrySlug}/${subject.slug}`.padEnd(42),
        match.kind.padEnd(6),
        `${String(match.features.length).padStart(3)} feat`,
        built ? `${String(built.polygons).padStart(3)} poly ${kb(built.bytes)} KB` : '         -',
        match.detail,
      ].join(' | ') + skip,
    )
  }

  const totalBytes = plan.reduce((sum, { built }) => sum + (built?.bytes ?? 0), 0)
  const unmatched = plan.filter(({ built }) => !built)
  const byKind = new Map<string, number>()
  for (const { match } of plan) byKind.set(match.kind, (byKind.get(match.kind) ?? 0) + 1)
  console.log(
    `\n${plan.length} regions, ${[...byKind].map(([kind, n]) => `${n} ${kind}`).join(', ')}; ` +
      `${(totalBytes / 1024).toFixed(0)} KB in all.`,
  )
  for (const { subject, match } of unmatched) {
    console.log(`  no shape: ${subject.countrySlug}/${subject.slug} (${match.detail})`)
  }

  if (options.out) {
    const shapes = Object.fromEntries(
      plan.flatMap(({ subject, built }) =>
        built ? [[`${subject.countrySlug}/${subject.slug}`, built.shape]] : [],
      ),
    )
    writeFileSync(options.out, JSON.stringify(shapes))
  }

  if (!options.write || !payload) {
    console.log(
      options.fromJson
        ? '\nOffline: nothing was read or written.'
        : '\nDry run: pass --write to store them.',
    )
    exitAfterFlush(unmatched.length > 0 ? 1 : 0)
    return
  }

  const dbHost = new URL(process.env.DATABASE_URL ?? 'postgres://unset').host
  console.warn(
    `\nWriting shapes to the database at ${dbHost}, below the collection's hooks.`,
  )
  let stored = 0
  let skipped = 0
  const failures: string[] = []
  for (const { subject, built, existing: has } of plan) {
    if (!built) continue
    if (has && !options.force) {
      skipped++
      continue
    }
    try {
      await withWatchdog(
        `Writing ${subject.slug}`,
        options.timeoutMs,
        payload.db.updateOne({
          collection: 'regions',
          id: subject.id,
          data: { shape: built.shape satisfies RegionShape },
          returning: false,
        }),
      )
      stored++
      console.log(`stored ${subject.countrySlug}/${subject.slug}`)
    } catch (error) {
      failures.push(`${subject.slug}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  console.log(`\nStored ${stored}, skipped ${skipped} that had one, ${failures.length} refused.`)
  for (const failure of failures) console.log(`  ${failure}`)
  exitAfterFlush(failures.length > 0 || unmatched.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  exitAfterFlush(1)
})
