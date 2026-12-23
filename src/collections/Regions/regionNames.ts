import { baseLanguage, type LocaleCode, LOCALES, type LocalizedText } from '@/lib/locales'

/**
 * A region's name in each locale.
 *
 * The locale the save was written in keeps what it wrote, and so does every variant of its
 * language (`en-AU` beside `en`): that is a person's choice of name, or the picker's. Every other
 * locale takes Mapbox's name in its language, else the English name, else the source.
 *
 * Every locale gets a value because the admin reads a localized field without fallback, and
 * `name` is required: a locale left empty would refuse a manager's save in it.
 */
export function regionNames(args: {
  sourceLocale: LocaleCode
  /** The name the save wrote, in `sourceLocale`. */
  source: string
  /** Mapbox's names, keyed by ISO 639-1 language. */
  found?: Readonly<Record<string, string>>
}): Required<LocalizedText> {
  const { sourceLocale, source, found } = args
  const sourceLanguage = baseLanguage(sourceLocale)
  const english = sourceLanguage === 'en' ? source : found?.en || source
  const names = {} as Required<LocalizedText>
  for (const { code } of LOCALES) {
    const language = baseLanguage(code)
    names[code] = language === sourceLanguage ? source : found?.[language] || english
  }
  return names
}
