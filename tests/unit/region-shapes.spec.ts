import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { regionShapeSchema } from '@/collections/Regions/regionShape'
import { SHAPES_DIR, shapeOf } from '@/collections/Regions/shapeOf'

import { buildShape } from '../../scripts/lib/regionShapeGeometry'
import { countryOfStateCode, groupShapeSources } from '../../scripts/lib/regionShapeSources'

const feature = (properties: Record<string, unknown>) => ({ properties })

describe('groupShapeSources', () => {
  it('finds a country by ISO_A2_EH where ISO_A2 is -99, and prefers its own feature over a dependency', () => {
    const france = feature({ ISO_A2: '-99', ISO_A2_EH: 'FR' })
    const australia = feature({ ISO_A2: 'AU', ISO_A2_EH: 'AU' })
    const ashmore = feature({ ISO_A2: '-99', ISO_A2_EH: 'AU' })
    const { countries } = groupShapeSources([france, ashmore, australia], [])

    expect(countries.get('FR')).toEqual([france])
    expect(countries.get('AU')).toEqual([australia])
    expect([...countries.keys()]).toEqual(['AU', 'FR'])
  })

  it('holds a state under its own code and under the code NE groups it in, trimmed', () => {
    const paris = feature({ iso_3166_2: 'FR-75', region_cod: 'FR-IDF\t' })
    const essonne = feature({ iso_3166_2: 'FR-91', region_cod: 'FR-IDF' })
    const { states } = groupShapeSources([], [paris, essonne])

    expect(states.get('FR-75')).toEqual([paris])
    expect(states.get('FR-IDF')).toEqual([paris, essonne])
  })

  it("skips NE's placeholder and malformed codes", () => {
    const { states } = groupShapeSources(
      [],
      [feature({ iso_3166_2: 'SY-X01~', region_cod: 'LV.VM' }), feature({ iso_3166_2: '-99' })],
    )
    expect(states.size).toBe(0)
  })

  it("files a state by its code's country, whatever NE's iso_a2 says", () => {
    expect(countryOfStateCode('US-PR')).toBe('US')
  })
})

describe('buildShape', () => {
  it('builds a geometry the schema accepts', () => {
    const square = {
      type: 'Feature' as const,
      properties: null,
      geometry: {
        type: 'Polygon' as const,
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            [0, 0],
          ],
        ],
      },
    }
    const built = buildShape([square], 'region')
    expect(regionShapeSchema.safeParse(built?.shape).success).toBe(true)
  })
})

describe('shapeOf', () => {
  it("reads a country's outline by its slug and a state's by its code", async () => {
    expect((await shapeOf({ level: 'country', slug: 'in' }))?.type).toBe('MultiPolygon')
    expect((await shapeOf({ level: 'region', isoCode: 'IN-MH' }))?.type).toMatch(/Polygon$/)
  })

  it('gives none to a state with no code, a city, or a code Natural Earth lacks', async () => {
    expect(await shapeOf({ level: 'region', isoCode: null, slug: 'england' })).toBeNull()
    expect(await shapeOf({ level: 'city', slug: 'in' })).toBeNull()
    expect(await shapeOf({ level: 'region', isoCode: 'XV-NM' })).toBeNull()
    expect(await shapeOf({ level: 'country', slug: 'fixture-vasanta' })).toBeNull()
  })

  it('reads no path a slug spells', async () => {
    expect(await shapeOf({ level: 'country', slug: '../shapes/in' })).toBeNull()
  })
})

describe('the committed outlines', () => {
  it('each parse as the schema the field declares', async () => {
    const problems: string[] = []
    for (const name of await readdir(SHAPES_DIR)) {
      const file = JSON.parse(await readFile(path.join(SHAPES_DIR, name), 'utf8'))
      const shapes = [file.country, ...Object.values(file.states)].filter(Boolean)
      for (const shape of shapes) {
        if (!regionShapeSchema.safeParse(shape).success) problems.push(name)
      }
    }
    expect(problems).toEqual([])
  })

  it('are traced into the standalone build, which bundles no file read off disk', async () => {
    const config = await readFile(path.resolve('next.config.ts'), 'utf8')
    expect(config).toContain(`'${path.relative(process.cwd(), SHAPES_DIR)}/**/*'`)
  })
})
