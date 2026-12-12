import { ValidationError } from 'payload'
import { describe, expect, it } from 'vitest'

import { requireIsoCodeShape } from '@/collections/Regions/hooks/requireIsoCodeShape'

type Args = Parameters<typeof requireIsoCodeShape>[0]
const store = (value: unknown, level = 'region') =>
  requireIsoCodeShape({
    data: { level },
    req: { t: (key: string) => key },
    value,
  } as unknown as Args)

describe('requireIsoCodeShape', () => {
  it('stores a code upper-case, and empty as null so the unique index admits many', () => {
    expect(store(' in-mh ')).toBe('IN-MH')
    expect(store('  ')).toBeNull()
    expect(store(null)).toBeNull()
    expect(store(undefined)).toBeNull()
  })

  it("takes a state's letter and digit subdivisions, and a country's two letters", () => {
    for (const code of ['IN-MH', 'FR-IDF', 'IT-62', 'JP-13', 'GB-WLS']) {
      expect(store(code)).toBe(code)
    }
    expect(store(' in ', 'country')).toBe('IN')
  })

  it('reads the level off the stored row when the write leaves it out', () => {
    const stored = requireIsoCodeShape({
      data: {},
      originalDoc: { level: 'country' },
      req: { t: (key: string) => key },
      value: 'fr',
    } as unknown as Args)
    expect(stored).toBe('FR')
  })

  // The field is hidden below a state, which would skip a validator — so the refusal has to
  // hold here, on the path an API write arrives on (#1329).
  it.each(['IN', 'MH', 'IN-', 'IN-MAHA', 'IND-MH', 'IN MH', 42])(
    'refuses %s on a state',
    (value) => {
      expect(() => store(value)).toThrow(ValidationError)
    },
  )

  it.each([
    ['IN-MH', 'country'],
    ['IND', 'country'],
    ['IN', 'city'],
    ['IN-MH', 'venue'],
  ])('refuses %s on a %s', (value, level) => {
    expect(() => store(value, level)).toThrow(ValidationError)
  })
})
