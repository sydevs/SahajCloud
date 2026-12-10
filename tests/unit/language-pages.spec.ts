/**
 * A service's pages in other languages (sydevs/SahajAtlasWeb#667): which reported pages are
 * checked, how a pass folds into the stored list, and which page counts per language.
 */
import { describe, expect, it } from 'vitest'

import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import {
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

describe('languagePageCandidates', () => {
  it('takes pages on the site reporting another language, newest first, never the primary', () => {
    const embedMetadata: EmbedMetadata = {
      'https://sahajayoga.fr/carte': report('2026-12-09', { language: 'en' }),
      'https://sahajayoga.fr/en/map': report('2026-12-01', { language: 'en' }),
      'https://www.sahajayoga.fr/de/karte': report('2026-12-08', { language: 'de' }),
      'https://sahajayoga.fr/fr/autre': report('2026-12-09', { language: 'fr' }),
      'https://elsewhere.org/en/map': report('2026-12-09', { language: 'en' }),
      'https://sahajayoga.fr/old': report('2026-12-09'),
    }
    expect(languagePageCandidates({ embedMetadata, site: SITE, primaryLanguage: 'fr' })).toEqual([
      'https://www.sahajayoga.fr/de/karte',
      'https://sahajayoga.fr/en/map',
    ])
  })

  it('checks at most a bounded number per pass', () => {
    const embedMetadata: EmbedMetadata = Object.fromEntries(
      Array.from({ length: MAX_LANGUAGE_PAGE_CANDIDATES + 3 }, (_, i) => [
        `https://sahajayoga.fr/p${i}`,
        report(`2026-12-0${(i % 9) + 1}`, { language: 'en' }),
      ]),
    )
    expect(
      languagePageCandidates({ embedMetadata, site: SITE, primaryLanguage: 'fr' }),
    ).toHaveLength(MAX_LANGUAGE_PAGE_CANDIDATES)
  })
})

describe('nextLanguagePages', () => {
  const KEY = 'https://sahajayoga.fr/en/map'

  it('stores what the marker attests, and routes by path only when the probe says so', () => {
    const next = nextLanguagePages({
      current: null,
      checks: [{ key: KEY, result: verified({ locale: 'en', base: '/en/map' }), pathServed: true }],
      primaryLanguage: 'fr',
      now: NOW,
    })
    expect(next[KEY]).toMatchObject({
      language: 'en',
      routing: 'path',
      base: '/en/map',
      home: null,
      verifiedAt: NOW.toISOString(),
      failureCount: 0,
    })
  })

  it('keeps the earlier routing when the probe could not tell, and query with no base', () => {
    const current: ClientLanguagePages = {
      [KEY]: { language: 'en', routing: 'path', verifiedAt: '2026-11-01T00:00:00.000Z' },
    }
    const unanswered = nextLanguagePages({
      current,
      checks: [{ key: KEY, result: verified({ locale: 'en', base: '/en/map' }) }],
      primaryLanguage: 'fr',
      now: NOW,
    })
    expect(unanswered[KEY]).toMatchObject({
      routing: 'path',
      verifiedAt: '2026-11-01T00:00:00.000Z',
    })

    const noBase = nextLanguagePages({
      current,
      checks: [{ key: KEY, result: verified({ locale: 'en', base: null }), pathServed: true }],
      primaryLanguage: 'fr',
      now: NOW,
    })
    expect(noBase[KEY]?.routing).toBe('query')
  })

  it('drops a page whose marker names no language, or the primary one', () => {
    for (const locale of [undefined, 'fr']) {
      const next = nextLanguagePages({
        current: null,
        checks: [{ key: KEY, result: verified({ locale }) }],
        primaryLanguage: 'fr',
        now: NOW,
      })
      expect(next).toEqual({})
    }
  })

  it('stops counting a page at the failure limit, and leaves an inconclusive one alone', () => {
    const current: ClientLanguagePages = {
      [KEY]: {
        language: 'en',
        verifiedAt: '2026-11-01',
        failureCount: CANONICAL_FAILURE_LIMIT - 1,
      },
    }
    const failed = nextLanguagePages({
      current,
      checks: [
        { key: KEY, result: { status: 'failed', reason: 'marker-absent' } as VerificationResult },
      ],
      primaryLanguage: 'fr',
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
      primaryLanguage: 'fr',
      now: NOW,
    })
    expect(unsure[KEY]).toBe(current[KEY])
  })
})

describe('countingLanguagePages', () => {
  const pages: ClientLanguagePages = {
    'https://sahajayoga.fr/en/map': { language: 'en', verifiedAt: '2026-11-02', routing: 'path' },
    'https://sahajayoga.fr/en/paris': {
      language: 'en',
      verifiedAt: '2026-11-01',
      routing: 'query',
    },
    'https://sahajayoga.fr/de': { language: 'de', verifiedAt: null },
    'https://other.org/es': { language: 'es', verifiedAt: '2026-11-01' },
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
