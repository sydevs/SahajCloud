import { describe, expect, it } from 'vitest'

import { regionShapeProblem } from '@/collections/Regions/regionShape'

const square = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
  [0, 0],
]

describe('regionShapeProblem', () => {
  it('accepts a polygon, a multipolygon, and nothing at all', () => {
    expect(regionShapeProblem({ type: 'Polygon', coordinates: [square] })).toBeNull()
    expect(
      regionShapeProblem({ type: 'MultiPolygon', coordinates: [[square], [square]] }),
    ).toBeNull()
    expect(regionShapeProblem(null)).toBeNull()
    expect(regionShapeProblem(undefined)).toBeNull()
    expect(regionShapeProblem({})).toBeNull()
  })

  it('accepts a hole and a third (altitude) coordinate', () => {
    const hole = [
      [0.2, 0.2],
      [0.4, 0.2],
      [0.4, 0.4],
      [0.2, 0.2],
    ]
    expect(regionShapeProblem({ type: 'Polygon', coordinates: [square, hole] })).toBeNull()
    expect(
      regionShapeProblem({ type: 'Polygon', coordinates: [square.map((p) => [...p, 12])] }),
    ).toBeNull()
  })

  it.each([
    ['a Feature', { type: 'Feature', geometry: { type: 'Polygon', coordinates: [square] } }],
    ['a point', { type: 'Point', coordinates: [1, 2] }],
    ['a list', [square]],
    ['a string', 'Polygon'],
    ['no coordinates', { type: 'Polygon' }],
    ['no rings', { type: 'Polygon', coordinates: [] }],
    ['a ring of three positions', { type: 'Polygon', coordinates: [square.slice(0, 3)] }],
    ['an open ring', { type: 'Polygon', coordinates: [square.slice(0, 4)] }],
    ['longitude out of range', { type: 'Polygon', coordinates: [[[181, 0], ...square.slice(1)]] }],
    ['latitude out of range', { type: 'Polygon', coordinates: [[[0, -91], ...square.slice(1)]] }],
    ['swapped lat/lon past 90', { type: 'Polygon', coordinates: [[[0, 100], ...square.slice(1)]] }],
    ['a string coordinate', { type: 'Polygon', coordinates: [[['0', 0], ...square.slice(1)]] }],
    ['a NaN coordinate', { type: 'Polygon', coordinates: [[[NaN, 0], ...square.slice(1)]] }],
    ['an empty multipolygon', { type: 'MultiPolygon', coordinates: [] }],
    [
      'a bad second polygon',
      { type: 'MultiPolygon', coordinates: [[square], [square.slice(0, 3)]] },
    ],
    ['a polygon where a multipolygon is declared', { type: 'MultiPolygon', coordinates: [square] }],
  ])('refuses %s with a message', (_label, value) => {
    expect(regionShapeProblem(value)).toEqual(expect.any(String))
  })
})
