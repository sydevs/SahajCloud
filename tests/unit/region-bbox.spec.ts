import { describe, expect, it } from 'vitest'

import { circleBbox } from '@/collections/Regions/regionBbox'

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
