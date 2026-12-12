/**
 * A service's map pages beside its setup page (sydevs/SahajAtlasWeb#667): which reported pages
 * are checked, how a pass folds into the stored list, and which page counts per language.
 */
import { describe, expect, it } from 'vitest'

import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import {
  chosenLanguagePages,
  countingLanguagePages,
  languagePageCandidates,
  MAX_LANGUAGE_PAGE_CANDIDATES,
  nextLanguagePages,
  reportedHome,
} from '@/lib/clients/languagePages'
import type { VerificationResult } from '@/lib/clients/verification'
import { CANONICAL_FAILURE_LIMIT } from '@/lib/clients/verification'
import type { ClientLanguagePages } from '@/payload-types'

const SITE = { domain: 'sahajayoga.fr', page: '/carte' }
const NOW = new Date('2026-12-10T00:00:00.000Z')

const report = (lastSeen: string, extra: Partial<EmbedMetadata[string]> = {}) => ({
  mode: 'inline' as const,
  topLevel: true,
  urlWritable: true,
  paramPersisted: true,
  routing: 'path' as const,
  lastSeen,
  ...extra,
})

const verified = (embed: { locale?: string; base?: string | null; home?: string | null }) =>
  ({
    status: 'verified',
    embed: {
      domain: 'sahajayoga.fr',
      mount: '/x',
      widgetVersion: 3,
      at: NOW.toISOString(),
      ...embed,
    },
  }) as VerificationResult

const NO_PAGES = {
  pages: null,
  choices: null,
  site: SITE,
  primaryLanguage: 'fr',
} as const

describe('languagePageCandidates', () => {
  it('takes pages on the site reporting a language, newest first, never the setup page', () => {
    const embedMetadata: EmbedMetadata = {
      'https://sahajayoga.fr/carte': report('2026-12-09', { locale: 'en' }),
      'https://sahajayoga.fr/en/map': report('2026-12-01', { locale: 'en' }),
      'https://www.sahajayoga.fr/de/karte': report('2026-12-08', { locale: 'de' }),
      'https://sahajayoga.fr/fr/autre': report('2026-12-09', { locale: 'fr' }),
      'https://elsewhere.org/en/map': report('2026-12-09', { locale: 'en' }),
      'https://sahajayoga.fr/old': report('2026-12-09'),
    }
    expect(languagePageCandidates({ ...NO_PAGES, embedMetadata })).toEqual([
      'https://sahajayoga.fr/fr/autre',
      'https://www.sahajayoga.fr/de/karte',
      'https://sahajayoga.fr/en/map',
    ])
  })

  it('checks at most a bounded number per pass', () => {
    const embedMetadata: EmbedMetadata = Object.fromEntries(
      Array.from({ length: MAX_LANGUAGE_PAGE_CANDIDATES + 3 }, (_, i) => [
        `https://sahajayoga.fr/p${i}`,
        report(`2026-12-0${(i % 9) + 1}`, { locale: 'en' }),
      ]),
    )
    expect(languagePageCandidates({ ...NO_PAGES, embedMetadata })).toHaveLength(
      MAX_LANGUAGE_PAGE_CANDIDATES,
    )
  })

  it('checks the page a language rests on before that language’s busier siblings', () => {
    const resting = 'https://sahajayoga.fr/de/karte'
    const embedMetadata: EmbedMetadata = {
      [resting]: report('2026-10-01', { locale: 'de' }),
      ...Object.fromEntries(
        Array.from({ length: MAX_LANGUAGE_PAGE_CANDIDATES }, (_, i) => [
          `https://sahajayoga.fr/de/p${i}`,
          report(`2026-12-0${i + 1}`, { locale: 'de' }),
        ]),
      ),
    }
    const candidates = languagePageCandidates({
      ...NO_PAGES,
      embedMetadata,
      pages: { [resting]: { locale: 'de', verifiedAt: '2026-10-01' } },
    })
    expect(candidates).toContain(resting)
  })

  it('gives every language a turn before any language a second page', () => {
    const embedMetadata: EmbedMetadata = {
      'https://sahajayoga.fr/de/karte': report('2026-10-01', { locale: 'de' }),
      ...Object.fromEntries(
        Array.from({ length: MAX_LANGUAGE_PAGE_CANDIDATES }, (_, i) => [
          `https://sahajayoga.fr/en/p${i}`,
          report(`2026-12-0${i + 1}`, { locale: 'en' }),
        ]),
      ),
    }
    expect(languagePageCandidates({ ...NO_PAGES, embedMetadata })).toContain(
      'https://sahajayoga.fr/de/karte',
    )
  })
})

describe('nextLanguagePages', () => {
  const KEY = 'https://sahajayoga.fr/en/map'

  it('stores what the marker attests, and routes by path only when the probe says so', () => {
    const next = nextLanguagePages({
      current: null,
      checks: [{ key: KEY, result: verified({ locale: 'en', base: '/en/map' }), pathServed: true }],
      now: NOW,
    })
    expect(next[KEY]).toMatchObject({
      locale: 'en',
      routing: 'path',
      base: '/en/map',
      home: null,
      verifiedAt: NOW.toISOString(),
      failureCount: 0,
    })
  })

  it('keeps the earlier routing when the probe could not tell, and query with no base', () => {
    const current: ClientLanguagePages = {
      [KEY]: { locale: 'en', routing: 'path', verifiedAt: '2026-11-01T00:00:00.000Z' },
    }
    const unanswered = nextLanguagePages({
      current,
      checks: [{ key: KEY, result: verified({ locale: 'en', base: '/en/map' }) }],
      now: NOW,
    })
    expect(unanswered[KEY]).toMatchObject({
      routing: 'path',
      verifiedAt: '2026-11-01T00:00:00.000Z',
    })

    const noBase = nextLanguagePages({
      current,
      checks: [{ key: KEY, result: verified({ locale: 'en', base: null }), pathServed: true }],
      now: NOW,
    })
    expect(noBase[KEY]?.routing).toBe('query')
  })

  it('drops a page whose marker names no language, and keeps one in the setup page’s', () => {
    const unnamed = nextLanguagePages({
      current: null,
      checks: [{ key: KEY, result: verified({}) }],
      now: NOW,
    })
    expect(unnamed).toEqual({})

    const sameLanguage = nextLanguagePages({
      current: null,
      checks: [{ key: KEY, result: verified({ locale: 'fr' }) }],
      now: NOW,
    })
    expect(sameLanguage[KEY]?.locale).toBe('fr')
  })

  it('stops counting a page at the failure limit, and leaves an inconclusive one alone', () => {
    const current: ClientLanguagePages = {
      [KEY]: {
        locale: 'en',
        verifiedAt: '2026-11-01',
        failureCount: CANONICAL_FAILURE_LIMIT - 1,
      },
    }
    const failed = nextLanguagePages({
      current,
      checks: [
        { key: KEY, result: { status: 'failed', reason: 'marker-absent' } as VerificationResult },
      ],
      now: NOW,
    })
    expect(failed[KEY]).toMatchObject({ verifiedAt: null, failureCount: CANONICAL_FAILURE_LIMIT })

    const unsure = nextLanguagePages({
      current,
      checks: [
        {
          key: KEY,
          result: { status: 'inconclusive', reason: 'provider-error' } as VerificationResult,
        },
      ],
      now: NOW,
    })
    expect(unsure[KEY]).toBe(current[KEY])
  })
})

describe('countingLanguagePages', () => {
  const pages: ClientLanguagePages = {
    'https://sahajayoga.fr/en/map': { locale: 'en', verifiedAt: '2026-11-02', routing: 'path' },
    'https://sahajayoga.fr/en/paris': {
      locale: 'en',
      verifiedAt: '2026-11-01',
      routing: 'query',
    },
    'https://sahajayoga.fr/de': { locale: 'de', verifiedAt: null },
    'https://other.org/es': { locale: 'es', verifiedAt: '2026-11-01' },
  }

  it('counts the first page verified in a language until the maintainer picks', () => {
    const counting = countingLanguagePages({
      pages,
      choices: null,
      site: SITE,
      primaryLanguage: 'fr',
    })
    expect([...counting.keys()]).toEqual(['en'])
    expect(counting.get('en')?.mount).toBe('/en/paris')
  })

  it("counts the maintainer's pick while it is verified", () => {
    const counting = countingLanguagePages({
      pages,
      choices: { en: '/en/map/' },
      site: SITE,
      primaryLanguage: 'fr',
    })
    expect(counting.get('en')).toMatchObject({ mount: '/en/map', routing: 'path' })
  })

  it('falls back to the page verified first while a pick is unconfirmed', () => {
    const args = {
      pages,
      choices: { en: '/en/unchecked', it: '/it/mappa' },
      site: SITE,
      primaryLanguage: 'fr',
    }
    expect(countingLanguagePages(args).get('en')?.mount).toBe('/en/paris')
    // The tab shows the pick the maintainer made, confirmed or not.
    expect(chosenLanguagePages(args).get('en')?.mount).toBe('/en/unchecked')
    expect(chosenLanguagePages(args).get('it')).toEqual({ mount: '/it/mappa', counting: null })
    expect(countingLanguagePages(args).has('it')).toBe(false)
  })

  it('gives the setup page’s own language no entry, whatever is picked', () => {
    const same: ClientLanguagePages = {
      'https://sahajayoga.fr/paris': { locale: 'fr', verifiedAt: '2026-11-01' },
    }
    const counting = countingLanguagePages({
      pages: same,
      choices: { fr: '/paris' },
      site: SITE,
      primaryLanguage: 'fr',
    })
    expect(counting.has('fr')).toBe(false)
  })
})

describe('reportedHome', () => {
  it('reads the home view a page last reported, null when it named none', () => {
    const embedMetadata: EmbedMetadata = {
      'https://sahajayoga.fr/en/map': report('2026-12-09', { home: '/fr/paris' }),
      'https://sahajayoga.fr/de': report('2026-12-09', { home: null }),
    }
    expect(reportedHome(embedMetadata, SITE, '/en/map')).toBe('/fr/paris')
    expect(reportedHome(embedMetadata, SITE, '/de')).toBeNull()
    expect(reportedHome(embedMetadata, SITE, '/nl')).toBeUndefined()
  })
})
