import { describe, expect, it } from 'vitest'

import { isoCodeProblem, normaliseIsoCode } from '@/collections/Regions/isoCode'

describe('a state ISO code', () => {
  it('is stored upper-case, and empty as null so the unique index admits many', () => {
    expect(normaliseIsoCode(' in-mh ')).toBe('IN-MH')
    expect(normaliseIsoCode('  ')).toBeNull()
    expect(normaliseIsoCode(null)).toBeNull()
  })

  it('takes letter and digit subdivisions, and nothing else', () => {
    for (const code of ['IN-MH', 'FR-IDF', 'IT-62', 'JP-13', 'GB-WLS', null]) {
      expect(isoCodeProblem(code)).toBeNull()
    }
    for (const code of ['IN', 'MH', 'IN-', 'IN-MAHA', 'IND-MH', 'in-mh', 'IN MH']) {
      expect(isoCodeProblem(code)).toMatch(/ISO 3166-2/)
    }
  })
})
