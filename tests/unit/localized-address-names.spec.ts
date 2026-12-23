import { describe, expect, it } from 'vitest'

import { localizedNames } from '@/jobs/LocalizeEventAddress/localizedNames'
import { LOCALES } from '@/lib/locales'

const source = { street: 'Typed Street 1', city: 'Typed Town' }

describe('localizedNames', () => {
  it('fills every locale, so no admin locale shows an empty field', () => {
    const { street, city } = localizedNames({ offered: ['en'], source })
    expect(Object.keys(street).sort()).toEqual(LOCALES.map(({ code }) => code).sort())
    expect(new Set(Object.values(street))).toEqual(new Set([source.street]))
    expect(new Set(Object.values(city))).toEqual(new Set([source.city]))
  })

  it('shows the street in an offered language, and English everywhere else', () => {
    const { street, city } = localizedNames({
      offered: ['ru', 'pt'],
      source,
      found: {
        en: { street: 'Tverskaya Street 1', city: 'Moscow' },
        ru: { street: 'Тверская улица, 1', city: 'Москва' },
        de: { street: null, city: 'Moskau' },
        pt: { street: 'Rua Tverskaya 1', city: 'Moscou' },
      },
    })
    expect(street.ru).toBe('Тверская улица, 1')
    expect(street['pt-BR']).toBe('Rua Tverskaya 1')
    expect(street.de).toBe('Tverskaya Street 1')
    expect(street['en-AU']).toBe('Tverskaya Street 1')
    expect(city.de).toBe('Moskau')
    expect(city.fr).toBe('Moscow')
  })

  it('names the street in a language Mapbox knows only when the class is offered in it', () => {
    const { street } = localizedNames({
      offered: ['en'],
      source,
      found: {
        en: { street: 'Tverskaya Street 1', city: 'Moscow' },
        ru: { street: 'Тверская улица, 1', city: 'Москва' },
      },
    })
    expect(street.ru).toBe('Tverskaya Street 1')
  })

  it('falls back to what the save wrote where Mapbox has no English', () => {
    const { street, city } = localizedNames({
      offered: ['en'],
      source,
      found: { de: { street: null, city: null } },
    })
    expect(street.en).toBe(source.street)
    expect(city.de).toBe(source.city)
  })

  it('drops a typed town ending the street wherever the town reads otherwise', () => {
    const { street } = localizedNames({
      offered: ['kn', 'en'],
      source: { street: 'M. G. Road, KARWAR ', city: 'Karwar' },
      found: { en: { street: null, city: 'Karwar' }, kn: { street: null, city: 'ಕಾರವಾರ' } },
    })
    expect(street.kn).toBe('M. G. Road')
    expect(street.en).toBe('M. G. Road, KARWAR ')
    expect(street.de).toBe('M. G. Road, KARWAR ')
  })

  it('keeps a street naming its town before the end, and names one that is only the town', () => {
    const named = (typed: string) =>
      localizedNames({
        offered: ['kn'],
        source: { street: typed, city: 'Karwar' },
        found: { kn: { street: null, city: 'ಕಾರವಾರ' } },
      }).street.kn
    expect(named('Karwar Road, Kodibag')).toBe('Karwar Road, Kodibag')
    expect(named('Karwar')).toBe('ಕಾರವಾರ')
  })
})
