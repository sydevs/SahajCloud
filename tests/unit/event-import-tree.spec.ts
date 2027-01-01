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
  lines.map((line) => [line.kind === 'class' ? `row ${line.row.row}` : line.cityId, line.cityId])

describe('importTreeLines', () => {
  it('opens each city once, at its first row, and keeps the file order beneath it', () => {
    const lines = importTreeLines(
      [result(2, 'Harbourton'), result(3, 'Saltmere'), result(4, 'Harbourton')],
      [],
    )
    expect(drawn(lines)).toEqual([
      ['city-named-Harbourton', 'city-named-Harbourton'],
      ['row 2', 'city-named-Harbourton'],
      ['city-named-Saltmere', 'city-named-Saltmere'],
      ['row 3', 'city-named-Saltmere'],
      ['row 4', 'city-named-Harbourton'],
    ])
  })

  it('matches a city the import created by the rows it took, not by its name', () => {
    // Renamed since the run, so the file's own city name no longer finds it.
    const lines = importTreeLines([result(3, 'Wellspring')], [created({ name: 'Well Spring' })])
    expect(drawn(lines)).toEqual([
      ['city-region-7', 'city-region-7'],
      ['row 3', 'city-region-7'],
    ])
    expect(lines[0]).toMatchObject({ kind: 'city', name: 'Well Spring' })
  })

  it('keeps a row the run refused under the city its town already got', () => {
    // Row 4 made no class, so the created city does not list it — but the run
    // made that city for row 3, and a second group would repeat the town.
    const lines = importTreeLines(
      [result(3, 'Wellspring'), result(4, 'Wellspring', { status: 'duplicate' })],
      [created()],
    )
    expect(drawn(lines)).toEqual([
      ['city-region-7', 'city-region-7'],
      ['row 3', 'city-region-7'],
      ['row 4', 'city-region-7'],
    ])
  })

  it('keeps a deleted city the import created, under the id its colour reads', () => {
    const lines = importTreeLines([result(3, 'Wellspring')], [created({ removed: true })])
    expect(lines.map(({ cityId }) => cityId)).toEqual(['city-removed-7', 'city-removed-7'])
  })

  it('keeps a city line out of a class line\u2019s id namespace', () => {
    // A deleted city with id 3 and a deleted class on file row 3 once shared
    // `removed-3`, which is a duplicate row key and one collapse toggle for two.
    const lines = importTreeLines(
      [result(3, 'Wellspring', { status: 'removed' })],
      [created({ id: 3, removed: true, rows: [3] })],
    )
    const ids = lines.map((line) =>
      line.kind === 'class' ? `${line.row.status}-${line.row.row}` : line.cityId,
    )
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('puts a row naming no city in a group of its own', () => {
    const lines = importTreeLines([result(2, 'Harbourton'), result(3, '', { status: 'error' })], [])
    expect(drawn(lines).at(-2)).toEqual(['city-none', 'city-none'])
    expect(drawn(lines).at(-1)).toEqual(['row 3', 'city-none'])
  })
})
