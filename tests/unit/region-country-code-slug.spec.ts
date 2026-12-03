/**
 * A geocoded country's slug must be its ISO code: Sahaj Atlas reads the flag,
 * the localized name and the visitor's own country from it, and India lost all
 * three while its slug was `india`.
 */
import { ValidationError } from 'payload'
import { describe, expect, it } from 'vitest'

import { requireCountryCodeSlug } from '@/collections/Regions/hooks/requireCountryCodeSlug'

const MAPBOX_PLACE_ID = 'dXJuOm1ieHBsYzpJbXM' // urn:mbxplc:Ims

type Args = Parameters<typeof requireCountryCodeSlug>[0]
const run = (data: Record<string, unknown>, originalDoc?: Record<string, unknown>) =>
  requireCountryCodeSlug({ data, originalDoc } as unknown as Args)

describe('requireCountryCodeSlug', () => {
  it('refuses a geocoded country named after itself', () => {
    expect(() => run({ level: 'country', mapboxId: MAPBOX_PLACE_ID, slug: 'india' })).toThrow(
      ValidationError,
    )
  })

  it('accepts its two-letter code', () => {
    const data = { level: 'country', mapboxId: MAPBOX_PLACE_ID, slug: 'in' }
    expect(run(data)).toBe(data)
  })

  it('refuses an uppercase code, since every slug is lowercase', () => {
    expect(() => run({ level: 'country', mapboxId: MAPBOX_PLACE_ID, slug: 'IN' })).toThrow(
      ValidationError,
    )
  })

  it('judges an update against the stored row for what it omits', () => {
    const stored = { level: 'country', mapboxId: MAPBOX_PLACE_ID, slug: 'in' }
    expect(() => run({ slug: 'india' }, stored)).toThrow(ValidationError)
    expect(run({ name: 'Bhārat' }, stored)).toEqual({ name: 'Bhārat' })
    expect(() => run({ level: 'country' }, { ...stored, level: 'region', slug: 'kerala' })).toThrow(
      ValidationError,
    )
  })

  it('leaves every level below a country alone', () => {
    expect(run({ level: 'region', mapboxId: MAPBOX_PLACE_ID, slug: 'kerala' })).toBeTruthy()
  })

  it('leaves a country with no real Mapbox place id alone (fixtures, tests)', () => {
    expect(
      run({ level: 'country', mapboxId: 'manual-fixture-vasanta', slug: 'fixture-vasanta' }),
    ).toBeTruthy()
    expect(run({ level: 'country', mapboxId: 'rd.countryA', slug: 'country-a' })).toBeTruthy()
  })
})
