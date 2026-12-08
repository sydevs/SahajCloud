import { describe, expect, it } from 'vitest'

import {
  circleBbox,
  isManualMapboxId,
  makeManualMapboxId,
  MANUAL_PREFIX,
} from '@/lib/mapbox/manualLocation'

/**
 * Hand-entered locations are now stored as a unique `manual-<suffix>` id (so they
 * coexist with the `mapboxId` unique constraint) while still being recognised as
 * "manual" by prefix. These pure helpers back that scheme.
 */
describe('manualLocation helpers', () => {
  describe('isManualMapboxId', () => {
    it('recognises the bare legacy sentinel and any manual- prefix', () => {
      expect(isManualMapboxId(MANUAL_PREFIX)).toBe(true)
      expect(isManualMapboxId('manual')).toBe(true)
      expect(isManualMapboxId('manual-3f2a')).toBe(true)
      expect(isManualMapboxId('manual-city:42')).toBe(true)
    })

    it('rejects real Mapbox ids and non-strings', () => {
      expect(isManualMapboxId('place.12345')).toBe(false)
      expect(isManualMapboxId('poi.abc')).toBe(false)
      expect(isManualMapboxId('manually')).toBe(false) // prefix must be `manual-`, not just leading text
      expect(isManualMapboxId('')).toBe(false)
      expect(isManualMapboxId(undefined)).toBe(false)
      expect(isManualMapboxId(null)).toBe(false)
      expect(isManualMapboxId(42)).toBe(false)
    })
  })

  describe('makeManualMapboxId', () => {
    it('is deterministic for a given seed and stays recognisably manual', () => {
      expect(makeManualMapboxId('city:42')).toBe('manual-city:42')
      expect(makeManualMapboxId('city:42')).toBe(makeManualMapboxId('city:42'))
      expect(isManualMapboxId(makeManualMapboxId('center:7'))).toBe(true)
    })

    it('generates a unique value when no seed is given', () => {
      const a = makeManualMapboxId()
      const b = makeManualMapboxId()
      expect(a).not.toBe(b)
      expect(isManualMapboxId(a)).toBe(true)
    })
  })

  describe('circleBbox', () => {
    const rounded = (box: number[] | null) => box?.map((n) => Math.round(n * 1000) / 1000)

    it('boxes the circle, wider in longitude away from the equator', () => {
      expect(rounded(circleBbox(0, 0, 11_132))).toEqual([-0.1, -0.1, 0.1, 0.1])
      expect(rounded(circleBbox(60, 10, 11_132))).toEqual([9.8, 59.9, 10.2, 60.1])
    })

    it('stays inside the world at a pole and the antimeridian', () => {
      expect(circleBbox(90, 179.99, 50_000)).toEqual([-180, expect.any(Number), 180, 90])
    })

    it('is null until the point and radius are all set', () => {
      expect(circleBbox(null, 0, 10)).toBeNull()
      expect(circleBbox(0, undefined, 10)).toBeNull()
      expect(circleBbox(0, 0, null)).toBeNull()
    })
  })
})
