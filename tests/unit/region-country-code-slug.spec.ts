import { ValidationError } from 'payload'
import { describe, expect, it } from 'vitest'

import { requireCountryCodeSlug } from '@/collections/Regions/hooks/requireCountryCodeSlug'

const MAPBOX_PLACE_ID = 'dXJuOm1ieHBsYzpJbXM' // urn:mbxplc:Ims

type Args = Parameters<typeof requireCountryCodeSlug>[0]
const run = (data: Record<string, unknown>) =>
  requireCountryCodeSlug({ data, req: { t: (key: string) => key } } as unknown as Args)

describe('requireCountryCodeSlug', () => {
  it.each(['india', 'IN', 'zq'])('refuses a geocoded country slugged %s', (slug) => {
    expect(() => run({ level: 'country', mapboxId: MAPBOX_PLACE_ID, slug })).toThrow(
      ValidationError,
    )
  })

  it('accepts its ISO code', () => {
    expect(run({ level: 'country', mapboxId: MAPBOX_PLACE_ID, slug: 'in' })).toBeUndefined()
  })

  it('leaves a level below country, and a country with no Mapbox place id, alone', () => {
    expect(run({ level: 'region', mapboxId: MAPBOX_PLACE_ID, slug: 'kerala' })).toBeUndefined()
    expect(run({ level: 'country', mapboxId: 'manual-fixture', slug: 'fixture' })).toBeUndefined()
    expect(run({ level: 'country', mapboxId: 'rd.countryA', slug: 'country-a' })).toBeUndefined()
  })
})
