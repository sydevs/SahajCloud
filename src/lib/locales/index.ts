/**
 * Centralized locale configuration for the application.
 * This is the single source of truth for all supported locales.
 */

import type { Locale, PayloadRequest } from 'payload'

import ISO6391 from 'iso-639-1'

export { getLanguageOptions } from './languageOptions'

export const LOCALES = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Spanish' },
  { code: 'de', label: 'German' },
  { code: 'it', label: 'Italian' },
  { code: 'fr', label: 'French' },
  { code: 'ru', label: 'Russian' },
  { code: 'ro', label: 'Romanian' },
  { code: 'cs', label: 'Czech' },
  { code: 'uk', label: 'Ukrainian' },
  { code: 'el', label: 'Greek' },
  { code: 'hy', label: 'Armenian' },
  { code: 'pl', label: 'Polish' },
  { code: 'pt-BR', label: 'Brazilian Portuguese' },
  { code: 'fa', label: 'Farsi/Persian' },
  { code: 'bg', label: 'Bulgarian' },
  { code: 'tr', label: 'Turkish' },
  { code: 'en-AU', label: 'Australian English' },
  { code: 'hu', label: 'Hungarian' },
  { code: 'nl', label: 'Dutch' },
  { code: 'kn', label: 'Kannada' },
  { code: 'fi', label: 'Finnish' },
] as const

/** TypeScript type for locale codes */
export type LocaleCode = (typeof LOCALES)[number]['code']

/** Every locale code, as `z.enum` and an OpenAPI `enum` take them. */
export const LOCALE_CODES = LOCALES.map(({ code }) => code) as [LocaleCode, ...LocaleCode[]]

/**
 * A locale's language without its region: `en-AU` → `en`, `pt-BR` → `pt`.
 *
 * Distributes over the union, so the set is exactly what `LOCALES` can reduce
 * to — a regional code is unrepresentable rather than merely discouraged.
 */
type WithoutRegion<T extends string> = T extends `${infer Base}-${string}` ? Base : T

export type BaseLanguage = WithoutRegion<LocaleCode>

/**
 * The language a locale is a variant of.
 *
 * What a word is spelled like belongs to the language, not the region, so a
 * list keyed this way holds for every variant of it (#957).
 */
export function baseLanguage(code: LocaleCode): BaseLanguage {
  return code.split('-')[0] as BaseLanguage
}

/** A localized text field in every locale, as a `locale: 'all'` read and write spell it. */
export type LocalizedText = Partial<Record<LocaleCode, string | null>>

/** The ISO 639-1 language of every locale, once each. */
export function localeLanguages(): BaseLanguage[] {
  return [...new Set(LOCALES.map(({ code }) => baseLanguage(code)))]
}

/** Default locale for the application */
export const DEFAULT_LOCALE: LocaleCode = 'en'

/** Get locale label by code */
export function getLocaleLabel(code: LocaleCode): string {
  const locale = LOCALES.find((l) => l.code === code)
  return locale?.label || code
}

/** Validate if a string is a valid locale code */
export function isValidLocale(code: string): code is LocaleCode {
  return LOCALES.some((l) => l.code === code)
}

/**
 * The locale a language code names, for a caller holding a language rather
 * than a locale — `Clients.language`, or a Wix site's `request.baseUrl`.
 *
 * ⚠ **A language is not a locale.** Two of ours (`pt-BR`, `en-AU`) have no bare
 * form, so `isValidLocale` alone sends every Portuguese site to English. A bare
 * subtag takes the first matching locale in `LOCALES` order — which is why `en`
 * precedes `en-AU` there — and an unknown one takes the default, since the page
 * still has to render.
 */
export function localeForLanguage(lang: string | null | undefined): LocaleCode {
  return matchLocale(lang) ?? DEFAULT_LOCALE
}

/**
 * {@link localeForLanguage} without the default: `null` for a language we have
 * no locale for, where a caller can leave the choice to someone else.
 */
export function matchLocale(lang: string | null | undefined): LocaleCode | null {
  if (!lang) return null
  if (isValidLocale(lang)) return lang

  const subtag = lang.split('-')[0].toLowerCase()
  return LOCALES.find((locale) => baseLanguage(locale.code) === subtag)?.code ?? null
}

/**
 * The locale a request is asking in, for a read that must come back in one language.
 *
 * ⚠ **`req.locale` is request-supplied and need not be a locale.** Payload clamps an
 * unknown code at the REST boundary but keeps `?locale=all` verbatim, and a read under it
 * answers every `localized` field as a `{ locale: value }` map — which any consumer
 * expecting text mishandles, often by calling a string method on an object.
 */
export function requestLocale(req: Pick<PayloadRequest, 'locale'>): LocaleCode {
  return req.locale && isValidLocale(req.locale) ? req.locale : DEFAULT_LOCALE
}

/**
 * The language of a code that need not be a locale, for a caller holding one.
 *
 * ⚠ **An admin locale is not a language.** `pt-BR` and `en-AU` are locales but
 * not ISO 639-1 codes, so anything feeding a `getLanguageOptions()` field —
 * `Events.languages`, and an import's batch default — needs the base subtag.
 *
 * ⚠ **`req.locale` is request-supplied and need not be a locale at all.**
 * `?locale=all` reaches here as `'all'`, whose base subtag is `'all'` — not a
 * language, and not a value those fields accept. An unrecognised code answers
 * with the default locale's language instead.
 */
export function baseLanguageOrDefault(code: string | undefined): BaseLanguage {
  return baseLanguage(code && isValidLocale(code) ? code : DEFAULT_LOCALE)
}

/**
 * Select options for the app's configured locales.
 *
 * Distinct from `getLanguageOptions()`, which offers every ISO 639-1 language.
 * Use this wherever a value must be a locale the CMS is actually translated
 * into — e.g. the locale a registrant's email is rendered in.
 */
export function getLocaleOptions(): { label: string; value: LocaleCode }[] {
  return LOCALES.map(({ code, label }) => ({ label, value: code }))
}

/** Special case labels for locales not in ISO 639-1 or needing override */
const LOCALE_LABEL_OVERRIDES: Record<string, string> = {
  'pt-BR': 'Brazilian Portuguese',
  'en-AU': 'Australian English',
  fa: 'Farsi/Persian',
}

/**
 * Build PayloadCMS locale configuration with:
 * - Labels from ISO 639-1 (with fallback for special codes)
 * - RTL flag for Farsi
 * - Fallback locale for non-English locales
 *
 * @returns Array of PayloadCMS Locale configurations
 */
export function buildPayloadLocales(): Locale[] {
  return LOCALES.map(({ code }) => {
    // Get label from override or ISO 639-1
    // For compound codes like 'pt-BR', the override answers first, then the base
    const isoLabel = ISO6391.getName(baseLanguage(code))
    const label = LOCALE_LABEL_OVERRIDES[code] || isoLabel || code

    const locale: Locale = {
      code,
      label,
    }

    // Add RTL for Farsi
    if (code === 'fa') {
      locale.rtl = true
    }

    // Add fallback for non-English locales
    if (code !== 'en') {
      locale.fallbackLocale = 'en'
    }

    return locale
  })
}

/** A Monday, so index 0–6 walks `MO`…`SU` in order. */
const WEEK_START = Date.UTC(2024, 0, 1)

/**
 * The seven weekday names in `code`, Monday first — locale data, not a date
 * shown to anyone (that is `@/lib/datetime`).
 *
 * Read off the platform rather than hand-listed: ICU already owns the data,
 * and a table would go stale the day a locale joins `LOCALES`. ⚠ **A code ICU
 * refuses answers `[]`** — it rejects a few well-formed tags outright, and a
 * caller walking every locale must not die on one of them.
 */
export function weekdayNames(code: string): string[] {
  let format: Intl.DateTimeFormat
  try {
    format = new Intl.DateTimeFormat(code, { weekday: 'long', timeZone: 'UTC' })
  } catch {
    return []
  }
  return Array.from({ length: 7 }, (_, day) => format.format(WEEK_START + day * 86_400_000))
}
