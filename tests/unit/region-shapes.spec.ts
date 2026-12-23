import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { regionShapeSchema, SHAPES_DIR, shapeOf } from '@/collections/Regions/shapeOf'

describe('shapeOf', () => {
  it("reads a country's or state's outline by its code", async () => {
    expect((await shapeOf({ level: 'country', isoCode: 'IN' }))?.type).toBe('MultiPolygon')
    expect((await shapeOf({ level: 'region', isoCode: 'IN-MH' }))?.type).toMatch(/Polygon$/)
  })

  it('reads the codes Mapbox spells differently from Natural Earth', async () => {
    const corsica = await shapeOf({ level: 'region', isoCode: 'FR-20R' })
    expect(corsica).toEqual(await shapeOf({ level: 'region', isoCode: 'FR-COR' }))
    expect(corsica).not.toBeNull()
    for (const isoCode of [
      ...['GF-GF', 'GP-GP', 'MQ-MQ', 'PF-PF', 'RE-RE', 'YT-YT'],
      ...['IN-CG', 'IN-OD', 'IN-TS', 'IN-UK'],
    ]) {
      expect((await shapeOf({ level: 'region', isoCode }))?.type, isoCode).toMatch(/Polygon$/)
    }
  })

  it('gives none to a place with no code, a city, or a code Natural Earth lacks', async () => {
    expect(await shapeOf({ level: 'region', isoCode: null })).toBeNull()
    expect(await shapeOf({ level: 'city', isoCode: 'IN' })).toBeNull()
    expect(await shapeOf({ level: 'region', isoCode: 'XV-NM' })).toBeNull()
    expect(await shapeOf({ level: 'country', isoCode: 'XV' })).toBeNull()
  })

  it('reads no path a code spells', async () => {
    expect(await shapeOf({ level: 'country', isoCode: '../shapes/in' })).toBeNull()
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
