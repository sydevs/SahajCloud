#!/usr/bin/env node
/**
 * Write the outlines the Regions `shape` field reads (`src/collections/Regions/shapeOf.ts`): one
 * file per country, `src/collections/Regions/shapes/<alpha-2>.json`, holding the country's
 * outline and every state's by ISO 3166-2 code. They come from Natural Earth (public domain) 10m
 * admin-0 and admin-1 GeoJSON, grouped in `lib/regionShapeSources.ts`. A state NE holds as
 * several parts is dissolved, and every outline is simplified to a few tens of KB.
 *
 * Touches no database: the output is committed, and ships with the next deploy. A re-run replaces
 * every file, so a code NE drops goes with it.
 *
 * Usage:
 *   pnpm tsx scripts/build-region-shapes.ts --adm0 <ne_10m_admin_0_countries.geojson> \
 *     --adm1 <ne_10m_admin_1_states_provinces.geojson>
 */
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import { type CountryShapes, SHAPES_DIR } from '../src/collections/Regions/shapeOf'
import { type Area, buildShape } from './lib/regionShapeGeometry'
import { countryOfStateCode, groupShapeSources, type NeFeature } from './lib/regionShapeSources'

type NeArea = Area & NeFeature

function flag(name: string): string {
  const at = process.argv.indexOf(name)
  const value = at >= 0 ? process.argv[at + 1] : undefined
  if (!value) throw new Error(`Pass ${name} <path to a Natural Earth GeoJSON file>.`)
  return value
}

const readFeatures = async (file: string): Promise<NeArea[]> =>
  (JSON.parse(await readFile(file, 'utf8')) as { features: NeArea[] }).features

async function main(): Promise<void> {
  const sources = groupShapeSources(
    await readFeatures(flag('--adm0')),
    await readFeatures(flag('--adm1')),
  )

  const files = new Map<string, CountryShapes>()
  const fileOf = (code: string) => {
    const key = code.toLowerCase()
    let file = files.get(key)
    if (!file) files.set(key, (file = { country: null, states: {} }))
    return file
  }
  const failed: string[] = []
  const coarsened: string[] = []
  const build = (code: string, features: Area[], level: 'country' | 'region') => {
    const built = buildShape(features, level)
    if (!built) failed.push(code)
    else if (built.coarsened > 0) coarsened.push(`${code} ×${2 ** built.coarsened}`)
    return built?.shape ?? null
  }

  for (const [code, features] of sources.countries) {
    const shape = build(code, features, 'country')
    if (shape) fileOf(code).country = shape
  }
  for (const [code, features] of [...sources.states].sort(([a], [b]) => a.localeCompare(b))) {
    const shape = build(code, features, 'region')
    if (shape) fileOf(countryOfStateCode(code)).states[code] = shape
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

  const states = [...files.values()].reduce((n, file) => n + Object.keys(file.states).length, 0)
  console.log(
    `${files.size} files, ${[...files.values()].filter((f) => f.country).length} countries, ` +
      `${states} states, ${(bytes / 1024 / 1024).toFixed(1)} MB.`,
  )
  if (coarsened.length) console.log(`Coarsened to fit: ${coarsened.join(', ')}`)
  if (failed.length) console.log(`No outline built: ${failed.join(', ')}`)
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
