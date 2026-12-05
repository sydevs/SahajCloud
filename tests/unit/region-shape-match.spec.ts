import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { regionShapeSchema } from '@/collections/Regions/regionShape'

import { buildShape } from '../../scripts/lib/regionShapeGeometry'
import {
  matchCountry,
  matchState,
  subjectsFromRegions,
  type NeFeature,
} from '../../scripts/lib/regionShapeMatch'

const feature = (properties: Record<string, unknown>): NeFeature => ({ properties })

describe('matchState', () => {
  const maharashtra = feature({ iso_3166_2: 'IN-MH', name_en: 'Maharashtra' })
  const paris = feature({ iso_3166_2: 'FR-75', region_cod: 'FR-IDF\t', name_en: 'Paris' })
  const essonne = feature({ iso_3166_2: 'FR-91', region_cod: 'FR-IDF', name_en: 'Essonne' })
  const admin1 = [maharashtra, paris, essonne]

  it('finds the feature its code names, or every feature NE groups under it', () => {
    expect(matchState('IN-MH', admin1).features).toEqual([maharashtra])
    expect(matchState('FR-IDF', admin1).features).toEqual([paris, essonne])
  })

  it('leaves a state with no code alone, and reports a code NE does not hold', () => {
    expect(matchState(null, admin1)).toMatchObject({ kind: 'uncoded', features: [] })
    expect(matchState('GB-WLS', admin1)).toMatchObject({ kind: 'none', features: [] })
  })
})

describe('subjectsFromRegions', () => {
  it('carries each state its country and code, and skips cities', () => {
    const subjects = subjectsFromRegions([
      { id: 1, level: 'country', slug: 'in' },
      { id: 2, level: 'region', slug: 'maharashtra', parent: 1, isoCode: 'IN-MH' },
      { id: 3, level: 'region', slug: 'midlands', parent: { id: 1 } },
      { id: 4, level: 'city', slug: 'pune', parent: 2 },
    ])
    expect(subjects.map(({ slug, countrySlug, isoCode }) => [slug, countrySlug, isoCode])).toEqual([
      ['in', 'in', null],
      ['maharashtra', 'in', 'IN-MH'],
      ['midlands', 'in', null],
    ])
  })
})

describe('matchCountry', () => {
  it('reads ISO_A2_EH where ISO_A2 is -99, and prefers the country to its dependency', () => {
    const france = feature({ ISO_A2: '-99', ISO_A2_EH: 'FR', NAME: 'France' })
    const australia = feature({ ISO_A2: 'AU', ISO_A2_EH: 'AU', NAME: 'Australia' })
    const ashmore = feature({ ISO_A2: '-99', ISO_A2_EH: 'AU', NAME: 'Ashmore and Cartier Is.' })
    expect(matchCountry('fr', [france]).features).toEqual([france])
    expect(matchCountry('au', [ashmore, australia]).features).toEqual([australia])
    expect(matchCountry('xx', [france]).kind).toBe('none')
  })
})

describe('buildShape', () => {
  const box = (x: number, y: number, size = 1) => ({
    type: 'Feature' as const,
    properties: {},
    geometry: {
      type: 'Polygon' as const,
      coordinates: [
        [
          [x, y],
          [x + size, y],
          [x + size, y + size],
          [x, y + size],
          [x, y],
        ],
      ],
    },
  })

  it('dissolves touching parts into one polygon and keeps distant ones apart', () => {
    const touching = buildShape([box(0, 0), box(1, 0)], 'region')
    expect(touching?.shape.type).toBe('Polygon')
    const apart = buildShape([box(0, 0), box(10, 10)], 'region')
    expect(apart?.shape.type).toBe('MultiPolygon')
    expect(apart?.polygons).toBe(2)
    expect(regionShapeSchema.safeParse(apart?.shape).success).toBe(true)
  })

  it('rounds to three decimals and coarsens until the shape fits', () => {
    const n = 4000
    const ring = Array.from({ length: n }, (_, i) => [
      Math.cos((2 * Math.PI * i) / n) * 5 + (i % 2) * 0.01,
      Math.sin((2 * Math.PI * i) / n) * 5,
    ])
    const wiggly = {
      type: 'Feature' as const,
      properties: {},
      geometry: { type: 'Polygon' as const, coordinates: [[...ring, ring[0] as number[]]] },
    }
    const built = buildShape([wiggly], 'region', 2_000)
    expect(built).not.toBeNull()
    expect(built?.bytes).toBeLessThanOrEqual(2_000)
    expect(built?.coarsened).toBeGreaterThan(0)
    expect(regionShapeSchema.safeParse(built?.shape).success).toBe(true)
    expect(JSON.stringify(built?.shape)).not.toMatch(/\.\d{4,}/)
  })
})

/**
 * Every production region against the real Natural Earth files: set
 * `REGION_SHAPES_ADM0`, `REGION_SHAPES_ADM1` and `REGION_SHAPES_REGIONS` (a REST dump of
 * the regions) to run it. Skipped without them — the files are not in the repo.
 */
const adm0Path = process.env.REGION_SHAPES_ADM0
const adm1Path = process.env.REGION_SHAPES_ADM1
const regionsPath = process.env.REGION_SHAPES_REGIONS

describe.skipIf(!adm0Path || !adm1Path || !regionsPath)('production regions', () => {
  it('every country and coded state finds its outline', () => {
    const read = (path: string) =>
      (JSON.parse(readFileSync(path, 'utf8')) as { features: NeFeature[] }).features
    const admin0 = read(adm0Path as string)
    const admin1 = read(adm1Path as string)
    const dump = JSON.parse(readFileSync(regionsPath as string, 'utf8')) as {
      docs: Parameters<typeof subjectsFromRegions>[0]
    }
    const subjects = subjectsFromRegions(dump.docs)

    const table = subjects.map((subject) => {
      const match =
        subject.level === 'country'
          ? matchCountry(subject.slug, admin0)
          : matchState(subject.isoCode, admin1)
      return {
        region: `${subject.countrySlug}/${subject.slug}`,
        kind: match.kind,
        features: match.features.length,
      }
    })
    console.table(table)
    expect(subjects.filter((s) => s.level === 'country')).toHaveLength(35)
    expect(subjects.filter((s) => s.level === 'region')).toHaveLength(105)
    expect(table.filter((row) => row.kind === 'none')).toEqual([])
  })
})
