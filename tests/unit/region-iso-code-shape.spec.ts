import { ValidationError } from 'payload'
import { describe, expect, it } from 'vitest'

import { requireIsoCodeShape } from '@/collections/Regions/hooks/requireIsoCodeShape'

type Args = Parameters<typeof requireIsoCodeShape>[0]
const store = (value: unknown) =>
  requireIsoCodeShape({ req: { t: (key: string) => key }, value } as unknown as Args)

describe('requireIsoCodeShape', () => {
  it('stores a code upper-case, and empty as null so the unique index admits many', () => {
    expect(store(' in-mh ')).toBe('IN-MH')
    expect(store('  ')).toBeNull()
    expect(store(null)).toBeNull()
    expect(store(undefined)).toBeNull()
  })

  it('takes letter and digit subdivisions', () => {
    for (const code of ['IN-MH', 'FR-IDF', 'IT-62', 'JP-13', 'GB-WLS']) {
      expect(store(code)).toBe(code)
    }
  })

  // The field is hidden below `level: 'region'`, which would skip a validator — so the refusal
  // has to hold here, on the path an API write arrives on (#1329).
  it.each(['IN', 'MH', 'IN-', 'IN-MAHA', 'IND-MH', 'IN MH', 42])('refuses %s', (value) => {
    expect(() => store(value)).toThrow(ValidationError)
  })
})
