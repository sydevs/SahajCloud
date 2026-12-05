#!/usr/bin/env node
/**
 * Store a real outline on every country and state: `regions.systemMeta.shape`, a bare GeoJSON
 * Polygon or MultiPolygon the Sahaj Atlas map outlines and frames. The outlines come from Natural
 * Earth (public domain) 10m admin-0 and admin-1 files, joined on ISO codes: a country's slug, a
 * state's `isoCode` (`scripts/lib/regionShapeMatch.ts`). A state is dissolved when NE holds it as
 * several parts, and every outline is simplified to a few tens of KB. A state with no code gets
 * no outline, and is listed as such.
 *
 * **A dry run unless `--write`.** It prints, per region, how it matched, how many NE features
 * and polygons it holds and its size, and writes nothing. A region that already has a shape is
 * skipped unless `--force`.
 *
 * ⚠ **A write sets the column through the database adapter, below the collection's hooks.** A
 * Local API save would cascade: `nestedDocsPlugin` resaves every descendant of the region it saves,
 * each running its own hooks (the point lookup, the sidebar and edge-cache purges), so one country
 * would be a write per state, city and venue beneath it, for a column none of them derive anything
 * from. The shape is built here, so no validator is needed to vouch for it. An edge cache still
 * holding the region expires within its TTL. A write that fails, or a code NE does not hold, is
 * listed and the run exits 1; a re-run carries on, since a region with a shape is skipped.
 *
 * Usage:
 *   pnpm tsx scripts/import-region-shapes.ts --adm0 <ne adm0.geojson> --adm1 <ne adm1.geojson>
 *   pnpm tsx scripts/import-region-shapes.ts --adm0 … --adm1 … --write [--force] [--only <slug,…>]
 *
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET.
 */
import dotenv from 'dotenv'
import { readFileSync } from 'node:fs'

import type { RegionSystemMeta } from '@/payload-types'

import type { NeFeature, RegionRow, RegionSubject, ShapeMatch } from './lib/regionShapeMatch'

import type { Area } from './lib/regionShapeGeometry'
import { buildShape } from './lib/regionShapeGeometry'
import { matchCountry, matchState, subjectsFromRegions } from './lib/regionShapeMatch'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

type NeArea = Area & NeFeature

interface Options {
  adm0: string
  adm1: string
  force: boolean
  only?: Set<string>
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
    only: only ? new Set(only.split(',').map((slug) => slug.trim())) : undefined,
    write: argv.includes('--write'),
  }
}

const readFeatures = (path: string): NeArea[] =>
  (JSON.parse(readFileSync(path, 'utf8')) as { features: NeArea[] }).features

interface Row {
  built: ReturnType<typeof buildShape>
  existing: boolean
  match: ShapeMatch<NeArea>
  subject: RegionSubject
}

const kb = (bytes: number) => (bytes / 1024).toFixed(1).padStart(6)

async function main(): Promise<void> {
  dotenv.config({ path: ['.env.local', '.env'] })
  const options = parseArgs(process.argv.slice(2))
  const admin0 = readFeatures(options.adm0)
  const admin1 = readFeatures(options.adm1)

  const payload = await loadPayloadWithoutSchemaChanges()
  const { docs } = await payload.find({
    collection: 'regions',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    where: { level: { in: ['country', 'region'] } },
    select: { slug: true, level: true, parent: true, isoCode: true, systemMeta: true },
  })
  const meta = new Map<number, RegionSystemMeta>(docs.map((doc) => [doc.id, doc.systemMeta ?? {}]))
  const existing = new Set(docs.filter((doc) => doc.systemMeta?.shape != null).map((doc) => doc.id))
  const subjects = subjectsFromRegions(docs as RegionRow[]).filter(
    (subject) => !options.only || options.only.has(subject.slug),
  )

  const plan: Row[] = subjects.map((subject) => {
    const match =
      subject.level === 'country'
        ? matchCountry(subject.slug, admin0)
        : matchState(subject.isoCode, admin1)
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
        match.kind.padEnd(7),
        `${String(match.features.length).padStart(3)} feat`,
        built ? `${String(built.polygons).padStart(3)} poly ${kb(built.bytes)} KB` : '         -',
        match.detail,
      ].join(' | ') + skip,
    )
  }

  const totalBytes = plan.reduce((sum, { built }) => sum + (built?.bytes ?? 0), 0)
  // A state with no code is left without an outline on purpose; only a code NE lacks is a fault.
  const unmatched = plan.filter(({ match }) => match.kind === 'none')
  const byKind = new Map<string, number>()
  for (const { match } of plan) byKind.set(match.kind, (byKind.get(match.kind) ?? 0) + 1)
  console.log(
    `\n${plan.length} regions, ${[...byKind].map(([kind, n]) => `${n} ${kind}`).join(', ')}; ` +
      `${(totalBytes / 1024).toFixed(0)} KB in all.`,
  )
  for (const { subject, match } of plan.filter(({ built }) => !built)) {
    console.log(`  no shape: ${subject.countrySlug}/${subject.slug} (${match.detail})`)
  }

  if (!options.write) {
    console.log('\nDry run: pass --write to store them.')
    exitAfterFlush(unmatched.length > 0 ? 1 : 0)
    return
  }

  const dbHost = new URL(process.env.DATABASE_URL ?? 'postgres://unset').host
  console.warn(`\nWriting shapes to the database at ${dbHost}, below the collection's hooks.`)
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
      await payload.db.updateOne({
        collection: 'regions',
        id: subject.id,
        data: {
          systemMeta: { ...meta.get(subject.id), shape: built.shape } satisfies RegionSystemMeta,
        },
        returning: false,
      })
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
