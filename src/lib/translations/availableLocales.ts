/**
 * Which locales a translations global serves, and which a web project offers:
 * the committed machine translations, by global and locale, and the
 * `availableLocales` an operator saved on the project's config global.
 */

import type { MachineFile } from './machineFiles'

import type { LocaleCode } from '@/lib/locales'
import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'

import { MACHINE_FILES } from './machine'
import { isEnglish } from './machineFiles'

/** A global's machine translation in a locale: the layer under an editor's override (`./resolve.ts`). */
export function machineFileFor(slug: string, locale: string): MachineFile | undefined {
  return MACHINE_FILES[slug]?.[locale]
}

/**
 * Whether a global serves a locale without a word typed by an editor: English
 * always, any other locale once its machine file exists. The unit check holds
 * every file complete, so presence is coverage.
 */
export function hasMachineTranslations(slug: string, locale: string): boolean {
  return isEnglish(locale) || machineFileFor(slug, locale) !== undefined
}

/**
 * A stored `availableLocales` as a usable list: valid codes only, each once,
 * in order; `[]` when nothing is usable. A code later dropped from `LOCALES`
 * would otherwise be published as an `hreflang` for a language the CMS can no
 * longer render, and a repeated `hreflang` is invalid markup.
 */
export function parseAvailableLocales(stored: unknown): LocaleCode[] {
  if (!Array.isArray(stored)) return []

  const seen = new Set<string>()
  const locales: LocaleCode[] = []
  for (const entry of stored) {
    if (typeof entry !== 'string') continue
    if (!isValidLocale(entry) || seen.has(entry)) continue
    seen.add(entry)
    locales.push(entry)
  }
  return locales
}

/**
 * The same list, English alone when nothing is configured. A `defaultValue`
 * applies only to a created row, and both config globals' rows predate the
 * field. Never a wider launch set: that would tell a crawler languages have
 * pages before an operator said any were translated.
 */
export function readAvailableLocales(stored: unknown): LocaleCode[] {
  const locales = parseAvailableLocales(stored)
  return locales.length > 0 ? locales : [DEFAULT_LOCALE]
}
