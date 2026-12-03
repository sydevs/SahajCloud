import { ValidationError } from 'payload'
import { describe, expect, it } from 'vitest'

import { requireCountryCodeSlug } from '@/collections/Regions/hooks/requireCountryCodeSlug'

const MAPBOX_PLACE_ID = 'dXJuOm1ieHBsYzpJbXM' // urn:mbxplc:Ims

type Args = Parameters<typeof requireCountryCodeSlug>[0]
const run = (data: Record<string, unknown>) =>
  requireCountryCodeSlug({ data, req: { t: (key: string) => key } } as unknown as Args)

describe('requireCountryCodeSlug', () => {
  it.each(['india', 'IN', 'i', 'in1'])('refuses a geocoded country slugged %s', (slug) => {
    expect(() => run({ level: 'country', mapboxId: MAPBOX_PLACE_ID, slug })).toThrow(
      ValidationError,
    )
  })

  it('accepts its ISO code', () => {
    expect(run({ level: 'country', mapboxId: MAPBOX_PLACE_ID, slug: 'in' })).toBeUndefined()
  })

  // Shape is the whole test, so a real code this project's country list omits
  // (`sj`) saves — and so does a hand-typed two-letter non-code.
  it.each(['sj', 'zq'])('accepts any two lowercase letters: %s', (slug) => {
    expect(run({ level: 'country', mapboxId: MAPBOX_PLACE_ID, slug })).toBeUndefined()
  })

  it('leaves a level below country, and a country with no Mapbox place id, alone', () => {
    expect(run({ level: 'region', mapboxId: MAPBOX_PLACE_ID, slug: 'kerala' })).toBeUndefined()
    expect(run({ level: 'country', mapboxId: 'manual-fixture', slug: 'fixture' })).toBeUndefined()
    expect(run({ level: 'country', mapboxId: 'rd.countryA', slug: 'country-a' })).toBeUndefined()
  })
})
