import { describe, expect, it } from 'vitest'

import { circleBbox, withMinimumSide } from '@/collections/Regions/regionBbox'

describe('circleBbox', () => {
  it('boxes the circle, wider in longitude away from the equator', () => {
    const near = (box: number[]) => box.map((n) => expect.closeTo(n, 3))
    expect(circleBbox(0, 0, 11_132)).toEqual(near([-0.1, -0.1, 0.1, 0.1]))
    expect(circleBbox(60, 10, 11_132)).toEqual(near([9.8, 59.9, 10.2, 60.1]))
  })

  it('stays inside the world at a pole and the antimeridian', () => {
    expect(circleBbox(90, 179.99, 50_000)).toEqual([-180, expect.any(Number), 180, 90])
  })

  // The pole above clamps to the whole world unaided. This is the case `whole` is for:
  // dLng is 180.6°, so west alone would reach -0.6 rather than -180.
  it('takes every longitude where the clamps alone answer a narrow box', () => {
    expect(circleBbox(0, 179.99, 20_100_000)).toEqual([-180, -90, 180, 90])
  })

  it('is null until the point and radius are all set', () => {
    expect(circleBbox(null, 0, 10)).toBeNull()
    expect(circleBbox(0, undefined, 10)).toBeNull()
    expect(circleBbox(0, 0, null)).toBeNull()
  })
})

describe('withMinimumSide', () => {
  const sides = (box: number[] | null) => {
    const [west, south, east, north] = box ?? []
    const midLat = ((south ?? 0) + (north ?? 0)) / 2
    return [
      ((east ?? 0) - (west ?? 0)) * 111_320 * Math.cos((midLat * Math.PI) / 180),
      ((north ?? 0) - (south ?? 0)) * 111_320,
    ]
  }

  it('grows a dot about its centre to 1 km a side', () => {
    const grown = withMinimumSide([11.7721, 45.2661, 11.7721, 45.2661])
    expect(sides(grown).map((n) => Math.round(n))).toEqual([1000, 1000])
    expect(((grown?.[0] ?? 0) + (grown?.[2] ?? 0)) / 2).toBeCloseTo(11.7721, 6)
  })

  it('grows only the short side, and leaves a wide box and one over the antimeridian alone', () => {
    const [width, height] = sides(withMinimumSide([10, 45, 10.5, 45.001]))
    expect(Math.round(height)).toBe(1000)
    expect(width).toBeGreaterThan(30_000)
    expect(withMinimumSide([11.151, 43.726, 11.339, 43.835])).toEqual([
      11.151, 43.726, 11.339, 43.835,
    ])
    expect(withMinimumSide([170, 50, -170, 60])).toEqual([170, 50, -170, 60])
    expect(withMinimumSide(null)).toBeNull()
  })

  it('applies to a manual circle', () => {
    expect(sides(circleBbox(-35.402, 149.1, 0.21)).map((n) => Math.round(n))).toEqual([1000, 1000])
  })
})
