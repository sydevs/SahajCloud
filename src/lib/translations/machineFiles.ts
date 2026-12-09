/**
 * The shape of the machine-translation files in `./machine/`, and what they
 * are owed — without loading them, so the tooling that writes them can run
 * while one is missing. `./availableLocales.ts` is the reader.
 *
 * One file per global and locale, every non-English locale in `LOCALES`. A
 * file holds `strings` — each declared key's machine text, keyed by its dotted
 * path — and `sources`, a hash of the English each was translated from, which
 * is how the check knows a key whose English has since changed. Nothing here
 * writes them: `pnpm translations:machine` does (`src/lib/translations/AGENTS.md`).
 */

import { baseLanguage, LOCALES, type LocaleCode } from '@/lib/locales'

import { type PluralCategory } from './pluralCategories'

export type MachineValue = string | Partial<Record<PluralCategory, string>>

export interface MachineFile {
  strings: Record<string, MachineValue>
  sources: Record<string, string>
}

export const TRANSLATIONS_SLUGS = [
  'sy-atlas-translations',
  'wm-web-translations',
  'wm-app-translations',
] as const

export type TranslationsSlug = (typeof TRANSLATIONS_SLUGS)[number]

export function isEnglish(locale: string): boolean {
  return locale.split('-')[0] === 'en'
}

/** Every locale a machine file is written for: each one that is not English. */
export function machineLocales(): LocaleCode[] {
  return LOCALES.map(({ code }) => code).filter((code) => baseLanguage(code) !== 'en')
}
