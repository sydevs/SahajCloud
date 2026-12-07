import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'

import { describe, expect, it } from 'vitest'

import { regionShapeSchema } from '@/collections/Regions/regionShape'
import { SHAPES_DIR, shapeOf } from '@/collections/Regions/shapeOf'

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
