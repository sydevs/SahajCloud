import { baseLanguage, LOCALES, type LocaleCode } from '@/lib/locales'
import type { PlaceNames } from '@/lib/mapbox/geocoder'

/** A localized address field's value in every locale, as a `locale: 'all'` write takes it. */
export type LocalizedValue = Record<LocaleCode, string | null>

/**
 * The street and town an offline class shows in each locale.
 *
 * The street is the class's own language's name wherever the class is offered
 * in that language, and the English name everywhere else: a seeker who reads
 * neither the local script nor the class's language still finds the place. The
 * town is its name in each locale's language wherever Mapbox has one.
 *
 * Every locale gets a value, English copied where it stands in, because the
 * admin reads a localized field without fallback: a locale left empty is an
 * empty Street field for a manager editing in it.
 *
 * With no `found`, the address is the hand-typed `source` in every locale — a
 * manual address, or a manager's own edit, which wins everywhere.
 */
export function localizedNames(args: {
  /** The class's languages, ISO 639-1. */
  offered: readonly string[]
  /** The value the save wrote: the fallback for every locale Mapbox leaves blank. */
  source: PlaceNames
  /** Mapbox's names, keyed by ISO 639-1 language. */
  found?: Readonly<Record<string, PlaceNames>>
}): { street: LocalizedValue; city: LocalizedValue } {
  const { offered, source, found } = args
  const english = found?.en
  const street = {} as LocalizedValue
  const city = {} as LocalizedValue

  for (const { code } of LOCALES) {
    const language = baseLanguage(code)
    const own = found?.[language]
    const ownStreet = offered.includes(language) ? own?.street : null
    street[code] = ownStreet || english?.street || source.street || null
    city[code] = own?.city || english?.city || source.city || null
  }

  return { street, city }
}

/** The ISO 639-1 language of every locale, once each: the languages a town is named in. */
export function localeLanguages(): string[] {
  return [...new Set(LOCALES.map(({ code }) => baseLanguage(code)))]
}
