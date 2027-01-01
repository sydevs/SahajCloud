import { describe, expect, it } from 'vitest'

import {
  importTreeLines,
  type RegionResultRow,
  type ResultRow,
} from '@/components/admin/EventImport/importTree'

const result = (row: number, city: string, over: Partial<ResultRow> = {}): ResultRow => ({
  row,
  status: 'draft',
  title: `Class ${row}`,
  city,
  schedule: 'Weekly',
  manager: null,
  at: null,
  ...over,
})

const created = (over: Partial<RegionResultRow> = {}): RegionResultRow => ({
  id: 7,
  name: 'Wellspring',
  parentName: 'Vasanta',
  classes: 1,
  removed: false,
  rows: [3],
  ...over,
})

/** Each line as `id` for a city, or `row <n>` for a class, with the city it sits under. */
const drawn = (lines: ReturnType<typeof importTreeLines>) =>
  lines.map((line) => [line.row ? `row ${line.row.row}` : line.cityId, line.cityId])

describe('importTreeLines', () => {
  it('opens each city once, at its first row, and keeps the file order beneath it', () => {
    const lines = importTreeLines(
      [result(2, 'Harbourton'), result(3, 'Saltmere'), result(4, 'Harbourton')],
      [],
    )
    expect(drawn(lines)).toEqual([
      ['city-Harbourton', 'city-Harbourton'],
      ['row 2', 'city-Harbourton'],
      ['city-Saltmere', 'city-Saltmere'],
      ['row 3', 'city-Saltmere'],
      ['row 4', 'city-Harbourton'],
    ])
  })

  it('matches a city the import created by the rows it took, not by its name', () => {
    // Renamed since the run, so the file's own city name no longer finds it.
    const lines = importTreeLines([result(3, 'Wellspring')], [created({ name: 'Well Spring' })])
    expect(drawn(lines)).toEqual([
      ['region-7', 'region-7'],
      ['row 3', 'region-7'],
    ])
    expect(lines[0].name).toBe('Well Spring')
  })

  it('keeps a deleted city the import created, under the id its colour reads', () => {
    const lines = importTreeLines([result(3, 'Wellspring')], [created({ removed: true })])
    expect(lines.map(({ cityId }) => cityId)).toEqual(['removed-7', 'removed-7'])
  })

  it('puts a row naming no city in a group of its own', () => {
    const lines = importTreeLines([result(2, 'Harbourton'), result(3, '', { status: 'error' })], [])
    expect(drawn(lines).at(-2)).toEqual(['no-city', 'no-city'])
    expect(drawn(lines).at(-1)).toEqual(['row 3', 'no-city'])
  })
})
