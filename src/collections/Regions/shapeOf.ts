import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { z } from 'zod'

import type { RegionShape } from '@/payload-types'

const position = z
  .array(z.number())
  .describe('`[longitude, latitude]`, with an optional third altitude value.')

const polygon = z
  .array(z.array(position))
  .describe('An outer ring, then any holes. Each ring repeats its first position as its last.')

/**
 * A region's outline: a bare GeoJSON Polygon or MultiPolygon, WGS84 `[lon, lat]`. The virtual
 * `shape` field reads it from the files below, so the schema types the field rather than
 * vouching for anyone's input.
 *
 * ⚠ No `minItems` anywhere: json-schema-to-typescript turns one into a tuple type, so a ring
 * of four would generate a four-position tuple that no built geometry can be assigned to.
 */
export const regionShapeSchema = z
  .discriminatedUnion('type', [
    z.object({ type: z.literal('Polygon'), coordinates: polygon }),
    z.object({ type: z.literal('MultiPolygon'), coordinates: z.array(polygon) }),
  ])
  .nullable()

/**
 * The outlines of one country and its states, as `scripts/build-region-shapes.ts` writes them
 * from Natural Earth. ⚠ `next.config.ts` traces this folder into the standalone build: a file
 * read off disk is not bundled.
 */
export const SHAPES_DIR = path.resolve(process.cwd(), 'src/collections/Regions/shapes')

export interface CountryShapes {
  country: RegionShape
  /** By ISO 3166-2 code. */
  states: Record<string, RegionShape>
}

/** Read once per country per process: a file is up to a few hundred KB, and never changes. */
const loaded = new Map<string, Promise<CountryShapes | null>>()

function countryShapes(code: string): Promise<CountryShapes | null> {
  // The code reaches a file path, so only two letters may.
  if (!/^[a-z]{2}$/.test(code)) return Promise.resolve(null)
  let shapes = loaded.get(code)
  if (!shapes) {
    shapes = readFile(path.join(SHAPES_DIR, `${code}.json`), 'utf8').then(
      (text) => JSON.parse(text) as CountryShapes,
      (error: NodeJS.ErrnoException) => {
        // A country Natural Earth does not hold has no file.
        if (error.code === 'ENOENT') return null
        loaded.delete(code)
        throw error
      },
    )
    loaded.set(code, shapes)
  }
  return shapes
}

export interface ShapeInputs {
  isoCode?: string | null
  level?: string | null
}

/**
 * A country's or state's outline, by its `isoCode`. Anything else, and a place with no code (the
 * UK's groupings of counties), has none.
 */
export async function shapeOf({ level, isoCode }: ShapeInputs): Promise<RegionShape> {
  if (!isoCode || (level !== 'country' && level !== 'region')) return null
  const shapes = await countryShapes(isoCode.slice(0, 2).toLowerCase())
  return (level === 'country' ? shapes?.country : shapes?.states[isoCode]) ?? null
}
