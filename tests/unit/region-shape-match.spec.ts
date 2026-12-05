import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

import { regionShapeProblem } from '@/collections/Regions/regionShape'

import { buildShape } from '../../scripts/lib/regionShapeGeometry'
import {
  matchCountry,
  matchRegion,
  normalise,
  subjectsFromRegions,
  type NeFeature,
} from '../../scripts/lib/regionShapeMatch'

const feature = (properties: Record<string, unknown>): NeFeature => ({ properties })

describe('normalise', () => {
  it('compares by lower-cased letters, whatever the script', () => {
    expect(normalise("Provence-Alpes-Côte d'Azur")).toBe(normalise('Provence Alpes Cote-d-Azur'))
    expect(normalise('Niederösterreich')).toBe('niederosterreich')
    expect(normalise('София-град')).toBe('софияград')
    expect(normalise('Москва')).toBe('москва')
    expect(normalise(null)).toBe('')
  })
})

describe('matchRegion', () => {
  const italy = [
    // NE tags Imperia with Lazio's alias, so an alias must never outvote the grouping field.
    feature({ iso_a2: 'IT', name: 'Imperia', name_alt: 'Lacio|Latium', region: 'Liguria' }),
    feature({ iso_a2: 'IT', name: 'Rome', name_alt: 'Lacio|Latium', region: 'Lazio' }),
    feature({ iso_a2: 'IT', name: 'Latina', region: 'Lazio' }),
    feature({
      iso_a2: 'IT',
      name: 'Bozen',
      name_en: 'Trentino-South Tyrol',
      region: 'Trentino-Alto Adige',
    }),
    feature({ iso_a2: 'IT', name: 'Trento', region: 'Trentino-Alto Adige' }),
  ]
  const subject = (countrySlug: string, slug: string, name: string) => ({
    countrySlug,
    level: 'region' as const,
    name,
    slug,
  })

  it('prefers a name field to a group, and a group to an alias', () => {
    const lazio = matchRegion(subject('it', 'lazio', 'Lazio'), [], italy)
    expect(lazio.kind).toBe('group')
    expect(lazio.features).toHaveLength(2)
  })

  it('tries each side of a slash', () => {
    const trentino = matchRegion(
      subject('it', 'trentino-alto-adige-südtirol', 'Trentino-Alto Adige/Südtirol'),
      [],
      italy,
    )
    expect(trentino.features).toHaveLength(2)
  })

  it('stays inside its own country', () => {
    const georgia = [
      feature({ iso_a2: 'GE', name: 'Georgia' }),
      feature({ iso_a2: 'US', name: 'Georgia' }),
    ]
    const match = matchRegion(subject('us', 'georgia', 'Georgia'), [], georgia)
    expect(match.features).toEqual([georgia[1]])
  })

  it('matches a localized name when no English one does', () => {
    const russia = [feature({ iso_a2: 'RU', name: 'Moskva', name_ru: 'Москва' })]
    expect(matchRegion(subject('ru', 'москва', 'Москва'), [], russia).kind).toBe('alias')
  })

  it('builds a composition from its recipe', () => {
    const england = [
      feature({ iso_a2: 'GB', geonunit: 'England', region: 'East Midlands' }),
      feature({ iso_a2: 'GB', geonunit: 'England', region: 'West Midlands' }),
      feature({ iso_a2: 'GB', geonunit: 'England', region: 'East' }),
      feature({ iso_a2: 'GB', geonunit: 'Scotland', region: 'Eastern' }),
    ]
    const midlands = matchRegion(subject('gb', 'midlands', 'Midlands'), [], england)
    expect(midlands.kind).toBe('recipe')
    expect(midlands.features).toEqual([england[0], england[1]])
    expect(matchRegion(subject('gb', 'east', 'East'), [], england).features).toEqual([england[2]])
  })

  it('reports none rather than guessing', () => {
    expect(matchRegion(subject('it', 'atlantis', 'Atlantis'), [], italy).kind).toBe('none')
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
    expect(regionShapeProblem(apart?.shape)).toBeNull()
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
    expect(regionShapeProblem(built?.shape)).toBeNull()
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
  it('every country and state finds its outline', () => {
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
          : matchRegion(subject, admin0, admin1)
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
