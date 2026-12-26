import { baseLanguage, LOCALES, type LocalizedText } from '@/lib/locales'
import type { PlaceNames } from '@/lib/mapbox/geocoder'
import { comparableText } from '@/lib/utilities/comparableText'

/**
 * The street and town an offline class shows in each locale.
 *
 * The street is the class's own language's name wherever the class is offered in that
 * language, and English everywhere else: a seeker who reads neither the local script nor the
 * class's language still finds the place. The town is Mapbox's name for each locale.
 *
 * Every locale gets a value, English copied where it stands in, because the admin reads a
 * localized field without fallback: a locale left empty is an empty Street field for a manager
 * editing in it.
 *
 * With no `found`, the hand-typed `source` is the address in every locale.
 */
export function localizedNames(args: {
  /** The class's languages, ISO 639-1. */
  offered: readonly string[]
  /** The value the save wrote: the fallback for every locale Mapbox leaves blank. */
  source: PlaceNames
  /** Mapbox's names, keyed by ISO 639-1 language. */
  found?: Readonly<Record<string, PlaceNames>>
}): { street: Required<LocalizedText>; city: Required<LocalizedText> } {
  const { offered, source, found } = args
  const english = found?.en
  const typedStreet = withoutTown(source.street, source.city)
  const street = {} as Required<LocalizedText>
  const city = {} as Required<LocalizedText>

  for (const { code } of LOCALES) {
    const language = baseLanguage(code)
    const own = found?.[language]
    const ownStreet = offered.includes(language) ? own?.street : null
    const town = own?.city || english?.city || source.city || null
    // A typed street that was only its town is the town, as a required Street takes a value.
    street[code] = ownStreet || english?.street || (typedStreet === '' ? town : typedStreet)
    city[code] = town
  }

  return { street, city }
}

/**
 * A typed street less a last part naming the typed town ("M. G. Road, Karwar" → "M. G. Road"),
 * since the town is shown beside it in each locale's own spelling. `''` where it was only the town.
 */
function withoutTown(street: string | null, town: string | null): string | null {
  const parts = street?.split(',') ?? []
  const last = parts.pop()
  if (!town || !last || comparableText(last) !== comparableText(town)) return street
  return parts.join(',').trim()
}
