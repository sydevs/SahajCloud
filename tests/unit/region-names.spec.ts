import { describe, expect, it } from 'vitest'

import { regionNames } from '@/collections/Regions/regionNames'
import { LOCALES } from '@/lib/locales'

const found = { en: 'Bengaluru', kn: 'ಬೆಂಗಳೂರು', de: 'Bangalore' }

describe('regionNames', () => {
  it('fills every locale, so no admin locale refuses a save for an empty name', () => {
    const names = regionNames({ sourceLocale: 'en', source: 'Bangalore City' })
    expect(Object.keys(names).sort()).toEqual(LOCALES.map(({ code }) => code).sort())
    expect(new Set(Object.values(names))).toEqual(new Set(['Bangalore City']))
  })

  it("keeps the source language's own name, and names the rest from Mapbox or the source", () => {
    const names = regionNames({ sourceLocale: 'en', source: 'Bangalore City', found })
    expect(names.en).toBe('Bangalore City')
    expect(names['en-AU']).toBe('Bangalore City')
    expect(names.kn).toBe('ಬೆಂಗಳೂರು')
    expect(names.de).toBe('Bangalore')
    expect(names.fr).toBe('Bangalore City')
  })

  it('takes English from Mapbox when the save was written in another locale, and falls back to it', () => {
    const names = regionNames({ sourceLocale: 'kn', source: 'ಬೆಂಗಳೂರು ನಗರ', found })
    expect(names.kn).toBe('ಬೆಂಗಳೂರು ನಗರ')
    expect(names.en).toBe('Bengaluru')
    expect(names.fr).toBe('Bengaluru')
  })

  it("names every locale from Mapbox when another locale's save holds the picker's English fill", () => {
    const names = regionNames({ sourceLocale: 'kn', source: 'Bengaluru', found })
    expect(names.kn).toBe('ಬೆಂಗಳೂರು')
    expect(names.en).toBe('Bengaluru')
    expect(names.de).toBe('Bangalore')
  })
})
