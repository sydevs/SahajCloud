/**
 * A service's map pages (sydevs/SahajAtlasWeb#667): which reported pages are checked, how a pass
 * folds into the stored list, which page counts per language, and the home view each shows.
 */
import { describe, expect, it } from 'vitest'

import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { MapPagesClient } from '@/lib/clients/mapPages'
import {
  chosenPages,
  countingPages,
  findMapPage,
  languagePageCandidates,
  mapPages,
  setupPageLocale,
  MAX_LANGUAGE_PAGE_CANDIDATES,
} from '@/lib/clients/mapPages'
import { CANONICAL_FAILURE_LIMIT } from '@/lib/clients/verification'
import type { ClientMapPages, ClientNominatedPages } from '@/payload-types'

const SITE = { domain: 'sahajayoga.fr', page: '/carte' }

const report = (lastSeen: string, extra: Partial<EmbedMetadata[string]> = {}) => ({
  mode: 'inline' as const,
  topLevel: true,
  urlWritable: true,
  paramPersisted: true,
  routing: 'path' as const,
  lastSeen,
  ...extra,
})

/**
 * One page's stored record, as a check writes it. `at: null` is a page that spent its failure
 * budget, which keeps its last-good snapshot and stops counting.
 */
const page = (
  mount: string,
  at: null | string,
  extra: {
    locale?: string
    base?: null | string
    home?: null | string
    routing?: 'path' | 'query'
    failureCount?: number
  } = {},
) => ({
  verified: {
    domain: 'sahajayoga.fr',
    mount,
    widgetVersion: 3,
    at: at ?? '2026-10-01T00:00:00.000Z',
    locale: extra.locale,
    base: extra.base ?? null,
    home: extra.home ?? null,
  },
  failureCount: at === null ? CANONICAL_FAILURE_LIMIT : (extra.failureCount ?? 0),
  attempts: [],
  ...(extra.routing
    ? { routingProbe: { at: at ?? '', verdict: extra.routing, failedAttempts: 0 } }
    : {}),
})

/**
 * A `clients` row, from the flat shape a case reads best in. The three records live in one
 * `systemMeta` column; nesting them at twenty call sites would say nothing a case needs
 * (`tests/AGENTS.md`, "Absorb shape changes in one place").
 */
const row = (fields: {
  site?: MapPagesClient['site']
  language?: string
  pages?: ClientMapPages
  embedMetadata?: EmbedMetadata
  nominatedPages?: ClientNominatedPages
}): MapPagesClient => ({
  site: fields.site,
  language: fields.language,
  systemMeta: {
    pages: fields.pages,
    embedMetadata: fields.embedMetadata,
    nominatedPages: fields.nominatedPages,
  },
})

const NO_PAGES = { site: SITE, language: 'fr' }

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
    expect(languagePageCandidates(row({ ...NO_PAGES, embedMetadata }))).toEqual([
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
    expect(languagePageCandidates(row({ ...NO_PAGES, embedMetadata }))).toHaveLength(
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
    const candidates = languagePageCandidates(
      row({
        ...NO_PAGES,
        embedMetadata,
        pages: { [resting]: page('/de/karte', '2026-10-01', { locale: 'de' }) },
      }),
    )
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
    expect(languagePageCandidates(row({ ...NO_PAGES, embedMetadata }))).toContain(
      'https://sahajayoga.fr/de/karte',
    )
  })
})

describe('countingPages', () => {
  const pages: ClientMapPages = {
    'https://sahajayoga.fr/en/map': page('/en/map', '2026-11-02', {
      locale: 'en',
      routing: 'path',
    }),
    'https://sahajayoga.fr/en/paris': page('/en/paris', '2026-11-01', {
      locale: 'en',
      routing: 'query',
    }),
    'https://sahajayoga.fr/de': page('/de', null, { locale: 'de' }),
    'https://other.org/es': page('/es', '2026-11-01', { locale: 'es' }),
  }

  it('counts the first page verified in a language until the maintainer picks', () => {
    const counting = countingPages(row({ ...NO_PAGES, pages }))
    expect([...counting.keys()]).toEqual(['en'])
    expect(counting.get('en')?.mount).toBe('/en/paris')
  })

  it("counts the maintainer's pick while it is verified", () => {
    const counting = countingPages(
      row({
        site: { ...SITE, languagePages: { en: '/en/map/' } },
        language: 'fr',
        pages,
      }),
    )
    expect(counting.get('en')).toMatchObject({ mount: '/en/map', routing: 'path' })
  })

  it('falls back to the page verified first while a pick is unconfirmed', () => {
    const args = {
      site: { ...SITE, languagePages: { en: '/en/unchecked', it: '/it/mappa' } },
      language: 'fr',
      pages,
    }
    expect(countingPages(row(args)).get('en')?.mount).toBe('/en/paris')
    // The tab shows the pick the maintainer made, confirmed or not.
    expect(chosenPages(row(args)).get('en')?.mount).toBe('/en/unchecked')
    expect(chosenPages(row(args)).get('it')).toEqual({ mount: '/it/mappa', counting: null })
    expect(countingPages(row(args)).has('it')).toBe(false)
  })

  it('chooses the atlas address in the service’s own language, whatever is picked', () => {
    const args = {
      site: { ...SITE, languagePages: { fr: '/paris' } },
      language: 'fr',
      pages: { 'https://sahajayoga.fr/paris': page('/paris', '2026-11-01') },
    }
    expect(chosenPages(row(args)).get('fr')).toEqual({ mount: '/carte', counting: null })
    const verified = {
      ...args,
      pages: {
        ...args.pages,
        'https://sahajayoga.fr/carte': page('/carte', '2026-11-03'),
      },
    }
    expect(countingPages(row(verified)).get('fr')).toMatchObject({ mount: '/carte', setup: true })
  })

  it('drops a pick once a check sees its page in another language', () => {
    const args = {
      site: { ...SITE, languagePages: { nl: '/en/map' } },
      language: 'fr',
      pages,
    }
    expect(chosenPages(row(args)).has('nl')).toBe(false)
    // Nor does it become the pick for the language its page speaks.
    expect(countingPages(row(args)).get('en')?.mount).toBe('/en/paris')
  })
})

describe('setupPageLocale', () => {
  const checked = (locale?: string, mount = '/carte') => ({
    site: SITE,
    language: 'en',
    pages: { [`https://sahajayoga.fr${mount}`]: page(mount, '2026-12-01', { locale }) },
  })

  it('is the language a check saw the page run in, ahead of the setting', () => {
    expect(setupPageLocale(row(checked('fr')))).toBe('fr')
    expect(countingPages(row(checked('fr'))).get('fr')).toMatchObject({
      mount: '/carte',
      setup: true,
    })
    expect(countingPages(row(checked('fr'))).has('en')).toBe(false)
  })

  it('is the setting where no check names one, or the check was of another page', () => {
    expect(setupPageLocale(row(checked()))).toBe('en')
    expect(setupPageLocale(row(checked('not-a-locale')))).toBe('en')
    expect(setupPageLocale(row(checked('fr', '/ancienne')))).toBe('en')
  })

  it('follows a report newer than the check, never an older one', () => {
    // A host that changed its `locale` list: the page reports its new language before a check.
    const reported = (lastSeen: string, mount = '/carte') => ({
      ...checked('fr', mount),
      embedMetadata: { [`https://sahajayoga.fr${mount}`]: report(lastSeen, { locale: 'de' }) },
    })
    expect(setupPageLocale(row(reported('2026-12-02T08:00:00.000Z')))).toBe('de')
    expect(setupPageLocale(row(reported('2026-11-30T08:00:00.000Z')))).toBe('fr')
    // Any checked page, not only the atlas address.
    const other = countingPages(row(reported('2026-12-02T08:00:00.000Z', '/paris')))
    expect(other.get('de')).toMatchObject({ mount: '/paris' })
    expect(other.has('fr')).toBe(false)
  })

  it('is the setting on a Wix site, whose router asks in it', () => {
    const wix = { ...checked('fr'), site: { ...SITE, track: 'wix' as const } }
    expect(setupPageLocale(row(wix))).toBe('en')
    expect(countingPages(row(wix)).get('en')).toMatchObject({ mount: '/carte', setup: true })
  })
})

describe('mapPages', () => {
  const client = {
    ...NO_PAGES,
    embedMetadata: {
      'https://sahajayoga.fr/en/map': report('2026-12-09', { locale: 'en', home: '/fr/paris' }),
      'https://sahajayoga.fr/de': report('2026-12-09', { locale: 'de', home: null }),
      'https://sahajayoga.fr/carte': report('2026-12-09', { locale: 'fr', home: '/fr/lyon' }),
    },
    pages: {
      'https://sahajayoga.fr/de': page('/de', '2026-12-01', { locale: 'de', home: '/de' }),
    },
  }

  it('lists the atlas address, the checked pages and the unchecked reports alike', () => {
    expect(
      mapPages(row(client)).map(({ mount, locale, health }) => [mount, locale, health]),
    ).toEqual([
      ['/carte', 'fr', 'unchecked'],
      ['/de', 'de', 'live'],
      ['/en/map', 'en', 'unchecked'],
    ])
  })

  it('reads the atlas address from the one store, with no branch of its own', () => {
    const checked = mapPages(
      row({
        ...client,
        pages: {
          ...client.pages,
          'https://sahajayoga.fr/carte': page('/carte', '2026-12-02', {
            base: '/carte',
            routing: 'query',
            failureCount: 1,
          }),
        },
      }),
    )
    expect(findMapPage(checked, { host: 'sahajayoga.fr', mount: '/carte' })).toMatchObject({
      setup: true,
      locale: 'fr',
      health: 'failing',
      failureCount: 1,
      routing: 'query',
    })
  })

  it("reads a page's home view from its marker once checked, else from its newest report", () => {
    const pages = mapPages(row(client))
    const homeAt = (mount: string) => findMapPage(pages, { host: 'www.sahajayoga.fr', mount })?.home
    expect(homeAt('/en/map/')).toBe('/fr/paris')
    expect(homeAt('/de')).toBe('/de')
    expect(homeAt('/carte')).toBe('/fr/lyon')
    expect(homeAt('/nl')).toBeUndefined()
  })
})

/**
 * A page the site named rather than one the widget was seen on (#1414): listed at once as
 * pending, checked under the same window, and counting for nobody until a check has loaded it.
 */
describe('nominated pages', () => {
  const named = (locale: string, lastSeen = '2026-12-09') => ({ locale, lastSeen })

  const site = {
    ...NO_PAGES,
    embedMetadata: {
      'https://sahajayoga.fr/en/map': report('2026-12-09', { locale: 'en' }),
    } satisfies EmbedMetadata,
    nominatedPages: {
      'https://sahajayoga.fr/nl/kaart': named('nl'),
    },
  }

  it('lists a named page as pending, with no visit to it and nothing for it to count on', () => {
    expect(
      findMapPage(mapPages(row(site)), { host: 'sahajayoga.fr', mount: '/nl/kaart' }),
    ).toMatchObject({
      locale: 'nl',
      health: 'unchecked',
      verifiedAt: null,
      home: null,
      routing: 'query',
    })
  })

  it('lists a page that is both named and verified once, under what the check found', () => {
    const both = mapPages(
      row({
        ...site,
        nominatedPages: { ...site.nominatedPages, 'https://sahajayoga.fr/de': named('nl') },
        pages: { 'https://sahajayoga.fr/de': page('/de', '2026-12-01', { locale: 'de' }) },
      }),
    )
    expect(both.filter(({ mount }) => mount === '/de')).toHaveLength(1)
    // The check attested German; the nomination claimed Dutch, and loses.
    expect(both.find(({ mount }) => mount === '/de')).toMatchObject({
      locale: 'de',
      health: 'live',
    })
  })

  it('takes a reported page’s language over a nomination of the same page', () => {
    const pages = mapPages(
      row({
        ...site,
        nominatedPages: { 'https://sahajayoga.fr/en/map': named('nl') },
      }),
    )
    expect(pages.filter(({ mount }) => mount === '/en/map')).toHaveLength(1)
    expect(pages.find(({ mount }) => mount === '/en/map')?.locale).toBe('en')
  })

  it('offers a named page to the nightly pass', () => {
    expect(languagePageCandidates(row(site))).toContain('https://sahajayoga.fr/nl/kaart')
  })

  it('takes the language from a nomination where the report carried none', () => {
    // `EmbedMountRecord.locale` is optional, so a page can be reported with no language.
    // Deduping on "the key is in embedMetadata" rather than on "a candidate was accepted"
    // threw the nomination away and left the page in no language at all.
    const client = {
      ...NO_PAGES,
      embedMetadata: {
        'https://sahajayoga.fr/nl/kaart': report('2026-12-09'),
      } satisfies EmbedMetadata,
      nominatedPages: { 'https://sahajayoga.fr/nl/kaart': named('nl') },
    }
    expect(languagePageCandidates(row(client))).toEqual(['https://sahajayoga.fr/nl/kaart'])
    expect(
      findMapPage(mapPages(row(client)), { host: 'sahajayoga.fr', mount: '/nl/kaart' }),
    ).toMatchObject({ locale: 'nl' })
  })

  it('spends one slot on a page that is both reported and named, not two', () => {
    // `pageKeys` dedupes what it is handed, so the listing hides this — but the window
    // is a slice of this array, and a key counted twice costs another language its turn.
    const candidates = languagePageCandidates(
      row({
        ...site,
        nominatedPages: { ...site.nominatedPages, 'https://sahajayoga.fr/en/map': named('en') },
      }),
    )
    expect(candidates).toEqual([...new Set(candidates)])
    expect(candidates).toHaveLength(2)
  })

  it('drops a named page off the service’s domain, and one naming no language', () => {
    const pages = mapPages(
      row({
        ...site,
        nominatedPages: {
          'https://elsewhere.example/nl/kaart': named('nl'),
          'https://sahajayoga.fr/no-language': { lastSeen: '2026-12-09' } as never,
        },
      }),
    )
    // `/carte` is the atlas address, always listed; neither refused nomination joins it.
    expect(pages.map(({ mount }) => mount)).toEqual(['/carte', '/en/map'])
  })

  it('never takes the turn of a reported page in the same language', () => {
    // One report stamps every page it names with its own instant, so the nomination
    // here is the freshest thing on the site — ranked on `lastSeen` alone it would
    // displace the page the map is demonstrably running on.
    const candidates = languagePageCandidates(
      row({
        ...NO_PAGES,
        embedMetadata: {
          'https://sahajayoga.fr/en/map': report('2026-12-01', { locale: 'en' }),
        },
        nominatedPages: { 'https://sahajayoga.fr/en/plan': named('en', '2026-12-31') },
      }),
    )
    expect(candidates).toEqual(['https://sahajayoga.fr/en/map', 'https://sahajayoga.fr/en/plan'])
  })

  it('still gives every language a turn before any language a second page', () => {
    const nominatedPages = Object.fromEntries(
      Array.from({ length: MAX_LANGUAGE_PAGE_CANDIDATES }, (_, i) => [
        `https://sahajayoga.fr/en/p${i}`,
        named('en', `2026-12-0${i + 1}`),
      ]),
    )
    const candidates = languagePageCandidates(
      row({
        ...NO_PAGES,
        nominatedPages: { ...nominatedPages, 'https://sahajayoga.fr/nl/kaart': named('nl') },
      }),
    )
    expect(candidates).toContain('https://sahajayoga.fr/nl/kaart')
    expect(candidates).toHaveLength(MAX_LANGUAGE_PAGE_CANDIDATES)
  })

  it('counts for no language until a check has loaded it', () => {
    // The whole trust boundary: a key holder can name a page, and naming it must buy
    // no canonical, no `<link rel="alternate">` and no sitemap row.
    const onlyNamed = {
      ...NO_PAGES,
      nominatedPages: { 'https://sahajayoga.fr/nl/kaart': named('nl') },
    }
    expect(chosenPages(row(onlyNamed)).get('nl')).toBeUndefined()
    expect(countingPages(row(onlyNamed)).get('nl')).toBeUndefined()

    const verified = {
      ...onlyNamed,
      pages: {
        'https://sahajayoga.fr/nl/kaart': page('/nl/kaart', '2026-12-10', { locale: 'nl' }),
      },
    }
    expect(countingPages(row(verified)).get('nl')).toMatchObject({
      mount: '/nl/kaart',
      health: 'live',
    })
  })

  it('is invisible to a read that selected neither store, as the resolvers’ does', () => {
    // `regionOwners.ts` selects no `nominatedPages`, so a nomination cannot reach a public URL
    // even if a later reader forgets to exclude it.
    expect(languagePageCandidates(row({ site: SITE, language: 'fr' }))).toEqual([])
  })
})
