/**
 * Locale Configuration Tests
 *
 * Tests for buildPayloadLocales() - the locale configuration builder.
 * This is separate from accessPlugin which handles permission-based locale filtering.
 */

import type { PayloadRequest } from 'payload'

import { describe, it, expect } from 'vitest'

import {
  baseLanguage,
  buildPayloadLocales,
  localeForLanguage,
  matchLocale,
  localeForRead,
  LOCALES,
} from '../../src/lib/locales'

// Build locales once for all tests
const allLocales = buildPayloadLocales()

describe('Locale Configuration (buildPayloadLocales)', () => {
  it('builds one locale per LOCALES entry, in order, with English first', () => {
    expect(allLocales.map((l) => l.code)).toEqual(LOCALES.map((l) => l.code))
    expect(allLocales[0].code).toBe('en')
  })

  it('sets RTL for Farsi locale', () => {
    const farsiLocale = allLocales.find((l) => l.code === 'fa')
    expect(farsiLocale?.rtl).toBe(true)
  })

  it('sets fallbackLocale to English for non-English locales', () => {
    const nonEnglishLocales = allLocales.filter((l) => l.code !== 'en')
    nonEnglishLocales.forEach((locale) => {
      expect(locale.fallbackLocale).toBe('en')
    })
  })

  it('does not set fallbackLocale for English', () => {
    const englishLocale = allLocales.find((l) => l.code === 'en')
    expect(englishLocale?.fallbackLocale).toBeUndefined()
  })

  it('has proper labels from ISO 639-1 or overrides', () => {
    const englishLocale = allLocales.find((l) => l.code === 'en')
    expect(englishLocale?.label).toBe('English')

    const germanLocale = allLocales.find((l) => l.code === 'de')
    expect(germanLocale?.label).toBe('German')

    // Check override for Brazilian Portuguese
    const ptBrLocale = allLocales.find((l) => l.code === 'pt-BR')
    expect(ptBrLocale?.label).toBe('Brazilian Portuguese')

    // Check override for Australian English
    const enAuLocale = allLocales.find((l) => l.code === 'en-AU')
    expect(enAuLocale?.label).toBe('Australian English')

    // Check override for Farsi
    const farsiLocale = allLocales.find((l) => l.code === 'fa')
    expect(farsiLocale?.label).toBe('Farsi/Persian')

    // ISO 639-1 labels for the newly added locales (no override needed)
    const hungarianLocale = allLocales.find((l) => l.code === 'hu')
    expect(hungarianLocale?.label).toBe('Hungarian')

    const dutchLocale = allLocales.find((l) => l.code === 'nl')
    expect(dutchLocale?.label).toBe('Dutch')
  })
})

describe('baseLanguage', () => {
  it.each([
    ['en-AU', 'en'],
    ['pt-BR', 'pt'],
    ['en', 'en'],
    ['fa', 'fa'],
  ] as const)('reduces %j to %j', (code, language) => {
    expect(baseLanguage(code)).toBe(language)
  })

  it('reduces every locale to a code carrying no region', () => {
    // A list keyed by language (the transcript glossary) holds for every
    // variant only while this is true of every locale.
    for (const { code } of LOCALES) {
      expect(baseLanguage(code)).not.toContain('-')
    }
  })
})

describe('localeForLanguage', () => {
  it('takes an exact locale code', () => {
    expect(localeForLanguage('pt-BR')).toBe('pt-BR')
  })

  it('resolves a bare subtag to a regional variant that has no bare form', () => {
    // The case a plain isValidLocale check sends to English.
    expect(localeForLanguage('pt')).toBe('pt-BR')
  })

  it('resolves a bare subtag to the unmarked variant where one exists', () => {
    expect(localeForLanguage('en')).toBe('en')
  })

  it('falls back to English rather than refusing', () => {
    expect(localeForLanguage('zz')).toBe('en')
    expect(localeForLanguage(undefined)).toBe('en')
    expect(localeForLanguage(null)).toBe('en')
  })

  it('answers null without the default, for a caller that can leave the choice open', () => {
    expect(matchLocale('pt')).toBe('pt-BR')
    expect(matchLocale('zz')).toBeNull()
    expect(matchLocale(null)).toBeNull()
  })
})

describe('localeForRead', () => {
  it('takes the locale the request names', () => {
    expect(localeForRead({ locale: 'es' })).toBe('es')
    expect(localeForRead({ locale: 'pt-BR' })).toBe('pt-BR')
  })

  /**
   * `?locale=all` names every language at once, and a read under it answers each localized
   * field as a `{ locale: value }` map — which a caller expecting text mishandles, often by
   * calling a string method on an object. Payload keeps it verbatim on `req.locale`.
   */
  it('answers the default for `all`, which names no single language', () => {
    expect(localeForRead({ locale: 'all' })).toBe('en')
  })

  it('answers the default for a code that is no locale, and for none at all', () => {
    // The cast is the case: Payload types `req.locale` as a configured code, and the
    // ⚠ above the clamp is that the request need not honour that.
    expect(localeForRead({ locale: 'zz' as PayloadRequest['locale'] })).toBe('en')
    expect(localeForRead({ locale: undefined })).toBe('en')
  })
})
