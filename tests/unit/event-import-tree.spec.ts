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

const region = (over: Partial<RegionResultRow> = {}): RegionResultRow => ({
  id: 7,
  name: 'Wellspring',
  removed: false,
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

  it('groups by the region a row belongs to, whatever the file calls the town', () => {
    const lines = importTreeLines(
      [result(2, 'Bangalore', { regionId: 7 }), result(3, 'Bengaluru', { regionId: 7 })],
      [region({ name: 'Bengaluru (Bangalore)' })],
    )
    expect(drawn(lines)).toEqual([
      ['city-region-7', 'city-region-7'],
      ['row 2', 'city-region-7'],
      ['row 3', 'city-region-7'],
    ])
    expect(lines[0]).toMatchObject({ kind: 'city', name: 'Bengaluru (Bangalore)' })
  })

  it('keeps two towns of one name apart', () => {
    const lines = importTreeLines(
      [result(2, 'Springfield', { regionId: 7 }), result(3, 'Springfield', { regionId: 8 })],
      [region(), region({ id: 8 })],
    )
    expect(lines.map(({ cityId }) => cityId)).toEqual([
      'city-region-7',
      'city-region-7',
      'city-region-8',
      'city-region-8',
    ])
  })

  it('puts a row refused before its town was looked up with the rows that spell it alike', () => {
    const lines = importTreeLines(
      [result(2, 'Wellspring', { status: 'error' }), result(3, 'Wellspring', { regionId: 7 })],
      [region()],
    )
    expect(drawn(lines)).toEqual([
      ['city-region-7', 'city-region-7'],
      ['row 2', 'city-region-7'],
      ['row 3', 'city-region-7'],
    ])
  })

  it('names a deleted city as the file does where nothing else knows its name', () => {
    const lines = importTreeLines(
      [result(3, 'Wellspring', { regionId: 7 })],
      [region({ name: undefined, removed: true })],
    )
    expect(lines[0]).toMatchObject({ cityId: 'city-removed-7', name: 'Wellspring' })
  })

  it('keeps a city line out of a class line\u2019s id namespace', () => {
    // A deleted city with id 3 and a deleted class on file row 3.
    const lines = importTreeLines(
      [result(3, 'Wellspring', { regionId: 3, status: 'removed' })],
      [region({ id: 3, removed: true })],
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
