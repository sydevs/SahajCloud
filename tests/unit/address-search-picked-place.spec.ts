/**
 * What the admin location picker writes when a manager picks a result (#893).
 *
 * Nothing else in the suite reads a v6 feature the way a picked result is read,
 * so a wrong key here would show up only as an address form that silently stops
 * filling itself in.
 */
import { describe, expect, it } from 'vitest'

import { readPickedPlace } from '@/components/admin/AddressSearchField/pickedPlace'
import type { MapboxFeature } from '@/lib/mapbox/feature'

/** The picked place, failing the case rather than the assertion when the shape is refused. */
function read(picked: unknown) {
  const place = readPickedPlace(picked)
  if (!place) throw new Error('the feature was refused by the schema')
  return place
}

/** A v6 address feature, as `/search/geocode/v6/forward` returns one. */
const address: MapboxFeature = {
  geometry: { coordinates: [-123.1207, 49.2827] },
  properties: {
    mapbox_id: 'dXJuOm1ieGFkcjo0Mg',
    name: '350 West Georgia Street',
    context: {
      address: { name: '350 West Georgia Street' },
      place: { name: 'Vancouver' },
      region: { region_code: 'BC', region_code_full: 'CA-BC', name: 'British Columbia' },
      postcode: { name: 'V6B 6B1' },
      country: { country_code: 'CA', name: 'Canada' },
    },
  },
}

describe('readPickedPlace', () => {
  it('fills every address sibling from a picked street number', () => {
    expect(read(address)).toEqual({
      address: {
        street: '350 West Georgia Street',
        city: 'Vancouver',
        region: 'BC',
        country: 'CA',
        postCode: 'V6B 6B1',
        longitude: -123.1207,
        latitude: 49.2827,
      },
      name: '350 West Georgia Street',
      mapboxId: 'dXJuOm1ieGFkcjo0Mg',
    })
  })

  it('takes the street from the address layer, not a property of its own', () => {
    // Search Box answered with `properties.address`; v6 has no such key, so a
    // reader still looking for one would fall through to the feature's name.
    const feature = {
      ...address,
      properties: { ...address.properties, name: 'Vancouver Public Library' },
    }
    expect(read(feature).address.street).toBe('350 West Georgia Street')
  })

  it('stands the feature name in for a match coarser than an address', () => {
    const street: MapboxFeature = {
      geometry: { coordinates: [-123.1, 49.28] },
      properties: {
        mapbox_id: 'mbx-street',
        name: 'West Georgia Street',
        context: { place: { name: 'Vancouver' }, country: { country_code: 'CA' } },
      },
    }
    expect(read(street).address).toMatchObject({
      street: 'West Georgia Street',
      city: 'Vancouver',
      country: 'CA',
    })
  })

  it('writes no coordinates where the feature carries no point', () => {
    const place = read({ properties: { mapbox_id: 'mbx-1', name: 'Nowhere' } })
    expect('latitude' in place.address).toBe(false)
    expect('longitude' in place.address).toBe(false)
  })

  it('reports no id when Mapbox returned none, so the caller can go manual', () => {
    expect(read({ properties: { name: 'Nowhere' } }).mapboxId).toBeUndefined()
  })

  describe('a shape the schema refuses fills nothing', () => {
    // The field writes a sibling per key it reads, so a drifted shape read as a
    // feature would overwrite a manager's town with `undefined` and look like a
    // picker that half works.
    it.each([
      ['no properties at all', { geometry: { coordinates: [1, 2] } }],
      [
        'a context layer that is not an object',
        { properties: { context: { place: 'Vancouver' } } },
      ],
      ['coordinates that are not numbers', { properties: {}, geometry: { coordinates: ['1'] } }],
      ['nothing', null],
    ])('refuses %s', (_label, picked) => {
      expect(readPickedPlace(picked)).toBeNull()
    })

    it('reads a key v6 spelled null as an absent one', () => {
      // Refusing a null would make a picked place that Mapbox answered fully fill
      // nothing at all, which looks to a manager like a picker that is simply broken.
      const place = read({
        geometry: null,
        properties: { name: 'Vancouver', full_address: null, context: { place: null } },
      })
      expect(place.name).toBe('Vancouver')
      expect(place.address.city).toBeUndefined()
    })
  })

  describe('the region code, which Mapbox spells three ways', () => {
    const withRegion = (region: Record<string, string>): MapboxFeature => ({
      properties: { context: { region, country: { country_code: 'CA' } } },
    })

    it('prefers the bare ISO 3166-2 code', () => {
      expect(read(withRegion({ region_code: 'BC' })).address.region).toBe('BC')
    })

    it('strips the country prefix off the full code', () => {
      expect(read(withRegion({ region_code_full: 'CA-BC' })).address.region).toBe('BC')
    })

    it('matches the region name against the country dropdown as a last resort', () => {
      expect(read(withRegion({ name: 'British Columbia' })).address.region).toBe('BC')
    })

    it('leaves it unset when nothing matches', () => {
      expect(read(withRegion({ name: 'Atlantis' })).address.region).toBeUndefined()
    })
  })

  describe("a picked country's or state's own ISO code", () => {
    const picked = (featureType: string) =>
      read({
        properties: {
          feature_type: featureType,
          context: {
            country: { country_code: 'IN' },
            region: { region_code: 'MH', region_code_full: 'IN-MH' },
          },
        },
      }).isoCode

    it("is a country's alpha-2 code, and a state's with the prefix the address sibling drops", () => {
      expect(picked('country')).toBe('IN')
      expect(picked('region')).toBe('IN-MH')
    })

    // A city carries its state's and country's context, and holds no code of its own —
    // writing one would put it under the column's unique index.
    it('is left unset for anything finer than a state', () => {
      expect(picked('place')).toBeUndefined()
    })
  })
})
