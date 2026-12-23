#!/usr/bin/env node
/**
 * Write the outlines the Regions `shape` field reads (`src/collections/Regions/shapeOf.ts`): one
 * file per country, `src/collections/Regions/shapes/<alpha-2>.json`, holding the country's
 * outline and every state's by ISO 3166-2 code. They come from Natural Earth (public domain) 10m
 * admin-0 and admin-1 GeoJSON, dissolved and simplified by mapshaper.
 *
 * Touches no database: commit the output, which ships with the next deploy. A re-run replaces
 * every file.
 *
 * Usage: `pnpm tsx scripts/build-region-shapes.ts --adm0 <ne_10m_admin_0_countries.geojson>
 *   --adm1 <ne_10m_admin_1_states_provinces.geojson>`
 */
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import type { RegionShape } from '@/payload-types'

import { type CountryShapes, SHAPES_DIR } from '../src/collections/Regions/shapeOf'

// Run through `pnpm dlx` at a pinned version rather than as a dependency: this script runs about
// once a year, and mapshaper's tree is ~80 packages.
const MAPSHAPER = 'mapshaper@0.8.21'
const ISO_3166_2 = '/^[A-Z]{2}-[A-Z0-9]{1,3}$/'

/**
 * Codes Mapbox gives a place (`region_code_full`, which fills `isoCode`) that Natural Earth spells
 * otherwise, each filed again under Mapbox's spelling. France's overseas regions come back under
 * their own country code, Corsica under its pre-2018 code, and four Indian states under the codes
 * ISO gave them in 2023. A two-letter source is a country.
 */
const MAPBOX_SPELLINGS: Record<string, string> = {
  'FR-20R': 'FR-COR',
  'GF-GF': 'FR-GUF',
  'GP-GP': 'FR-GUA',
  'IN-CG': 'IN-CT',
  'IN-OD': 'IN-OR',
  'IN-TS': 'IN-TG',
  'IN-UK': 'IN-UT',
  'MQ-MQ': 'FR-MTQ',
  'PF-PF': 'PF',
  'RE-RE': 'FR-LRE',
  'YT-YT': 'FR-MAY',
}

interface Outline {
  properties: { code: string }
  geometry: RegionShape | null
}

/**
 * One outline per `code`: the input's features, filtered, dissolved on the code, and simplified
 * to an interval (metres) of `1 / detail` of the outline's own width, capped at `cap`.
 *
 * Detail in proportion to size keeps a city-state as recognisable as Siberia; the cap keeps the
 * largest (Nunavut) near 70 KB.
 */
async function outlines(
  input: string,
  code: string,
  test: string,
  detail: number,
  cap: number,
): Promise<Outline[]> {
  const dir = await mkdtemp(path.join(tmpdir(), 'region-shapes-'))
  const output = path.join(dir, 'out.json')
  try {
    execFileSync(
      'pnpm',
      [
        'dlx',
        MAPSHAPER,
        '-i',
        input,
        '-each',
        `code = ${code}`,
        '-filter',
        `${test}.test(code)`,
        '-dissolve',
        'code',
        '-simplify',
        'variable',
        `interval=Math.min(${cap}, Math.sqrt(this.area) / ${detail})`,
        'keep-shapes',
        '-o',
        output,
        'format=geojson',
        'precision=0.001',
      ],
      { stdio: ['ignore', 'ignore', 'inherit'] },
    )
    return (JSON.parse(await readFile(output, 'utf8')) as { features: Outline[] }).features
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

async function main(): Promise<void> {
  const { adm0, adm1 } = parseArgs({
    options: { adm0: { type: 'string' }, adm1: { type: 'string' } },
  }).values
  if (!adm0 || !adm1)
    throw new Error('Pass --adm0 and --adm1 <path to a Natural Earth GeoJSON file>.')
  // A country is every admin-0 feature whose `ISO_A2_EH` names it: `ISO_A2` is -99 for France and
  // Norway, and `CN-TW` for Taiwan. So Australia takes in its external territories, which the
  // atlas frames only when a class is there.
  const countries = await outlines(adm0, 'ISO_A2_EH', '/^[A-Z]{2}$/', 60, 10_000)
  // A state is the admin-1 feature its code names (`iso_3166_2`), or every feature Natural Earth
  // groups under a code (`region_cod`, trimmed: some French values carry a tab), as France's and
  // Italy's regions are their departments and provinces.
  const states = [
    ...(await outlines(adm1, 'iso_3166_2', ISO_3166_2, 130, 3_000)),
    ...(await outlines(adm1, 'String(region_cod || "").trim()', ISO_3166_2, 130, 3_000)),
  ]

  const files = new Map<string, CountryShapes>()
  // A state is filed by its code's country, which is not always NE's own (`US-PR`, Crimea's `UA-*`).
  const fileOf = (code: string) => {
    const key = code.slice(0, 2).toLowerCase()
    let file = files.get(key)
    if (!file) files.set(key, (file = { country: null, states: {} }))
    return file
  }
  for (const { properties, geometry } of countries) {
    if (geometry) fileOf(properties.code).country = geometry
  }
  for (const { properties, geometry } of states.sort((a, b) =>
    a.properties.code.localeCompare(b.properties.code),
  )) {
    if (geometry) fileOf(properties.code).states[properties.code] ??= geometry
  }
  for (const [spelling, source] of Object.entries(MAPBOX_SPELLINGS)) {
    const file = files.get(source.slice(0, 2).toLowerCase())
    const shape = source.length === 2 ? file?.country : file?.states[source]
    if (!shape) throw new Error(`Natural Earth has no ${source}, which ${spelling} stands for.`)
    fileOf(spelling).states[spelling] = shape
  }

  await mkdir(SHAPES_DIR, { recursive: true })
  for (const stale of await readdir(SHAPES_DIR)) {
    if (stale.endsWith('.json')) await rm(path.join(SHAPES_DIR, stale))
  }
  let bytes = 0
  for (const [code, file] of [...files].sort(([a], [b]) => a.localeCompare(b))) {
    const text = JSON.stringify(file)
    bytes += text.length
    await writeFile(path.join(SHAPES_DIR, `${code}.json`), `${text}\n`)
  }

  const stateCount = [...files.values()].reduce((n, f) => n + Object.keys(f.states).length, 0)
  console.log(
    `${files.size} files, ${[...files.values()].filter((f) => f.country).length} countries, ` +
      `${stateCount} states, ${(bytes / 1024 / 1024).toFixed(1)} MB.`,
  )
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
