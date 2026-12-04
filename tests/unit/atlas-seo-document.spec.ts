import { describe, expect, it } from 'vitest'

import {
  breadcrumbList,
  compactNode,
  jsonLdEscape,
  jsonLdGraph,
} from '@/endpoints/atlas/seo/jsonLd'
import type { CanonicalLinksInput } from '@/endpoints/atlas/seo/seoDocument'
import {
  buildEventSeo,
  buildRegionSeo,
  buildRootSeo,
  canonicalLinks,
  eventCard,
  truncateAtWord,
} from '@/endpoints/atlas/seo/seoDocument'
import type { AtlasSeoBreadcrumb, AtlasSeoEventCard } from '@/endpoints/responseTypes'
import { plainTextToLexical } from '@/lib/richEditor/plainTextToLexical'
import type { Event } from '@/payload-types'

/**
 * The shaping half of `GET /api/atlas/seo` (#645) — everything the endpoint
 * decides once the reads have come back. It is all pure, so it is all tested
 * here rather than through the endpoint, where a failure would say only that
 * some field was wrong.
 */

const PATH_CANONICAL = 'https://wemeditate.com/map/gb/london'
const QUERY_CANONICAL = 'https://sahajayoga.nl/locatelessons/?atlas=/nl/amsterdam'

/** 9:26 AM in Asia/Calcutta (UTC+5:30). */
const FIRST_DATE = '2026-06-13T03:56:00.000Z'

/**
 * A representative enabled set. It is a *fixture*, not the product's list —
 * that lives on the `sy-atlas-config` global now, so a test asserting a
 * specific ten would be asserting a default nobody has to keep.
 */
const ENABLED = ['cs', 'de', 'en', 'fr', 'nl'] as const

const breadcrumbs: AtlasSeoBreadcrumb[] = [
  { name: 'United Kingdom', route: '/gb', url: 'https://wemeditate.com/map/gb' },
  { name: 'London', route: '/gb/london', url: PATH_CANONICAL },
]

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: 1204,
    title: 'Evening Meditation',
    languages: ['en'],
    eventType: 'offline',
    inactive: false,
    address: {
      venueName: 'Friends Meeting House',
      street: '12 Broad Street',
      city: 'London',
      region: 'Greater London',
      postCode: 'W1 2AB',
      country: 'United Kingdom',
      latitude: 51.5,
      longitude: -0.12,
    },
    schedule: {
      firstDate: FIRST_DATE,
      firstDate_tz: 'Asia/Calcutta',
      recurrenceType: 'WEEKLY',
      interval: 1,
      weekdays: ['SA'],
      endTime: '20:30',
      lastDate: '2027-01-01T00:00:00.000Z',
    },
    ...overrides,
  } as Event
}

describe('jsonLdEscape', () => {
  // The whole reason this function exists: the string it returns is echoed into
  // a WordPress template that never passes through `wp_kses`.
  it('leaves no `</script` or `<!--` for an HTML parser to act on', () => {
    const escaped = jsonLdEscape({ name: 'Meditation </script><script>alert(1)</script>' })
    expect(escaped).not.toContain('</script')
    expect(escaped).not.toContain('<')
    expect(escaped).toContain('\\u003c')
  })

  it('escapes an HTML comment opener, which also ends a script element early', () => {
    expect(jsonLdEscape({ name: 'a <!-- b' })).not.toContain('<!--')
  })

  it('escapes ampersands, closing off entity-decoding template layers', () => {
    const escaped = jsonLdEscape({ name: 'Tea &amp; Meditation' })
    expect(escaped).not.toContain('&')
    expect(escaped).toContain('\\u0026')
  })

  it('escapes the two Unicode line separators', () => {
    const escaped = jsonLdEscape({ name: 'a b c' })
    expect(escaped).toContain('\\u2028')
    expect(escaped).toContain('\\u2029')
    expect(escaped).not.toContain(' ')
    expect(escaped).not.toContain(' ')
  })

  // Every replacement is a valid JSON escape for the same character, so this is
  // an encoding change and never a content change. If that ever stops holding,
  // consumers get corrupted structured data rather than a loud failure.
  it('round-trips: the escaped output parses back to the original value', () => {
    const value = {
      '@type': 'Event',
      name: 'A & B </script> <!-- c   d',
      nested: { list: ['<x>', '&', 'plain'] },
    }
    expect(JSON.parse(jsonLdEscape(value))).toEqual(value)
  })

  it('never returns undefined, so the return type holds for any input', () => {
    expect(jsonLdEscape(undefined)).toBe('null')
  })
})

describe('compactNode', () => {
  it('drops empty values, which structured-data validators warn on', () => {
    expect(compactNode({ a: 'x', b: null, c: undefined, d: '', e: [], f: 0, g: false })).toEqual({
      a: 'x',
      f: 0,
      g: false,
    })
  })
})

describe('breadcrumbList', () => {
  it('says nothing for a trail of one — a crawler already knows that much', () => {
    expect(breadcrumbList([{ name: 'United Kingdom', url: 'https://x.test/gb' }])).toBeNull()
  })

  it('numbers rungs from 1 and omits `item` where no URL can be published', () => {
    const list = breadcrumbList([
      { name: 'United Kingdom', url: 'https://x.test/gb' },
      { name: 'London', url: null },
    ]) as { itemListElement: Record<string, unknown>[] }
    expect(list.itemListElement[0]).toEqual({
      '@type': 'ListItem',
      position: 1,
      name: 'United Kingdom',
      item: 'https://x.test/gb',
    })
    expect(list.itemListElement[1]).not.toHaveProperty('item')
  })
})

describe('jsonLdGraph', () => {
  it('always emits a `@graph`, so the envelope is one shape for every route', () => {
    expect(jsonLdGraph([{ '@type': 'Place' }, null])).toEqual({
      '@context': 'https://schema.org',
      '@graph': [{ '@type': 'Place' }],
    })
  })
})

describe('canonicalLinks', () => {
  /**
   * The owner publishes in English here, so `en` is the language the bare
   * canonical serves and every other language has a `?locale=` page of its own.
   */
  const links = (overrides: Partial<CanonicalLinksInput> = {}) =>
    canonicalLinks({
      webUrl: PATH_CANONICAL,
      locale: 'en',
      ownerLanguage: 'en',
      locales: ENABLED,
      localeQuery: false,
      ...overrides,
    })

  it('emits one row per widget locale plus x-default', () => {
    const { alternates } = links()
    expect(alternates).toHaveLength(ENABLED.length + 1)
    expect(alternates.at(-1)).toEqual({ hreflang: 'x-default', href: PATH_CANONICAL })
  })

  // The defect #1343 fixes: a `?locale=en` alternate declared the bare URL as
  // its canonical, so the cluster contradicted itself and was discarded.
  it('gives the owner’s own language the bare canonical, and every other `?locale=`', () => {
    const { alternates } = links()
    expect(alternates.find((row) => row.hreflang === 'en')?.href).toBe(PATH_CANONICAL)
    expect(alternates.find((row) => row.hreflang === 'fr')?.href).toBe(
      `${PATH_CANONICAL}?locale=fr`,
    )
  })

  // The service publishes in Dutch, so `nl` is the page the bare URL serves and
  // English is the one that moves to a parameter.
  it('follows the owner’s language, not English', () => {
    const { alternates } = links({ ownerLanguage: 'nl' })
    expect(alternates.find((row) => row.hreflang === 'nl')?.href).toBe(PATH_CANONICAL)
    expect(alternates.find((row) => row.hreflang === 'en')?.href).toBe(
      `${PATH_CANONICAL}?locale=en`,
    )
  })

  // An operator can disable the owner's own language. The bare page still
  // exists and still serves everyone, so x-default keeps naming it — it is just
  // no longer advertised as a language of its own.
  it('reaches the bare canonical only through x-default when the owner’s language is off', () => {
    const { alternates } = links({ ownerLanguage: 'de', locales: ['en', 'fr'] })
    expect(alternates.map((row) => row.href)).toEqual([
      `${PATH_CANONICAL}?locale=en`,
      `${PATH_CANONICAL}?locale=fr`,
      PATH_CANONICAL,
    ])
  })

  it('joins with `&` when the canonical already carries a query — the `query` routing shape', () => {
    const { alternates } = links({ webUrl: QUERY_CANONICAL })
    expect(alternates.find((row) => row.hreflang === 'fr')?.href).toBe(
      `${QUERY_CANONICAL}&locale=fr`,
    )
  })

  it('emits nothing without a canonical — a cluster of guesses is worse than none', () => {
    expect(links({ webUrl: null })).toEqual({ canonical: null, alternates: [] })
  })

  // `Clients.language` is written by the Install tab and nothing backfills it,
  // so folding absent into English would publish `hreflang="en"` for a page
  // nobody said was English. These clients keep the cluster they already had.
  it('claims no language for an owner that has declared none', () => {
    const { canonical, alternates } = links({ ownerLanguage: null, locales: ['en', 'nl'] })
    expect(canonical).toBe(PATH_CANONICAL)
    expect(alternates).toEqual([
      { hreflang: 'en', href: `${PATH_CANONICAL}?locale=en` },
      { hreflang: 'nl', href: `${PATH_CANONICAL}?locale=nl` },
      { hreflang: 'x-default', href: PATH_CANONICAL },
    ])
  })

  // `pt` and `en-AU` have no bare form and no bare-subtag locale respectively,
  // so a language is matched to a locale rather than compared to one (#957).
  it('matches a bare subtag against the locale it names', () => {
    const { alternates } = links({ ownerLanguage: 'pt', locales: ['en', 'pt-BR'] })
    expect(alternates.find((row) => row.hreflang === 'pt-BR')?.href).toBe(PATH_CANONICAL)
  })

  // `Clients.language` offers every ISO 639-1 code, and `localeForLanguage`
  // answers `en` for the 164 the CMS has no locale for — which would hand the
  // `en` row a page served in Swedish.
  it('claims no language for an owner publishing in one the atlas does not offer', () => {
    const { alternates } = links({ ownerLanguage: 'sv', locales: ['en', 'nl'] })
    expect(alternates).toEqual([
      { hreflang: 'en', href: `${PATH_CANONICAL}?locale=en` },
      { hreflang: 'nl', href: `${PATH_CANONICAL}?locale=nl` },
      { hreflang: 'x-default', href: PATH_CANONICAL },
    ])
  })

  // `en` precedes `en-AU` only by luck of the enabled order, so an exact code
  // is matched before a bare subtag rather than whichever row comes first.
  it('prefers the exact locale over a regional variant of the same language', () => {
    const { alternates } = links({ ownerLanguage: 'en', locales: ['en-AU', 'en'] })
    expect(alternates.find((row) => row.hreflang === 'en')?.href).toBe(PATH_CANONICAL)
    expect(alternates.find((row) => row.hreflang === 'en-AU')?.href).toBe(
      `${PATH_CANONICAL}?locale=en-AU`,
    )
  })

  // The point of moving this to the global: turning a language off has to stop
  // us telling crawlers that language still has a page.
  it('emits exactly the locales it is given, in order', () => {
    const { alternates } = links({ locales: ['fr', 'nl'] })
    expect(alternates.map((row) => row.hreflang)).toEqual(['fr', 'nl', 'x-default'])
  })

  it('emits nothing when no locale is enabled, rather than a lone x-default', () => {
    // An x-default with no alternates is a cluster of one, which says nothing a
    // canonical does not already say.
    expect(links({ locales: [] }).alternates).toEqual([])
  })

  describe('which page the answer is about', () => {
    it('names the `?locale=` page the host says it is rendering', () => {
      expect(links({ locale: 'fr', localeQuery: true }).canonical).toBe(
        `${PATH_CANONICAL}?locale=fr`,
      )
      expect(links({ webUrl: QUERY_CANONICAL, locale: 'fr', localeQuery: true }).canonical).toBe(
        `${QUERY_CANONICAL}&locale=fr`,
      )
    })

    // The owner's language has no `?locale=` page: the bare URL is it, which is
    // also why that row carries no parameter above.
    it('stays bare for the owner’s own language, flag or no flag', () => {
      expect(links({ locale: 'en', localeQuery: true }).canonical).toBe(PATH_CANONICAL)
    })

    // Every host built before the flag existed asks exactly this way, and its
    // pages are the bare ones.
    it('stays bare without the flag, whatever locale was asked for', () => {
      expect(links({ locale: 'fr' }).canonical).toBe(PATH_CANONICAL)
    })

    // Both rows describe the same page, so a host printing the cluster beside
    // its own canonical sees them agree rather than compete.
    it('matches the cluster row for the locale it was asked about', () => {
      const { canonical, alternates } = links({ locale: 'fr', localeQuery: true })
      expect(alternates.find((row) => row.hreflang === 'fr')?.href).toBe(canonical)
    })
  })
})

describe('truncateAtWord', () => {
  it('leaves text that already fits untouched, ellipsis included', () => {
    expect(truncateAtWord('short enough', 40)).toBe('short enough')
  })

  it('cuts at a word boundary and marks the cut', () => {
    const cut = truncateAtWord('one two three four five six seven eight', 20)
    expect(cut.length).toBeLessThanOrEqual(20)
    expect(cut.endsWith('…')).toBe(true)
    expect(cut).not.toMatch(/\s…$/)
  })

  it('falls back to a hard cut rather than returning almost nothing', () => {
    // No usable boundary in the first half — better a clipped word than a
    // two-character description.
    expect(truncateAtWord(`${'x'.repeat(30)} y`, 10)).toBe('xxxxxxxxx…')
  })
})

describe('buildEventSeo', () => {
  const base = {
    route: '/gb/london/1204',
    webUrl: PATH_CANONICAL,
    breadcrumbs,
    // Resolved by the endpoint, not read off the event — see `EventSeoInput`.
    images: [],
    locale: 'en' as const,
    ownerLanguage: 'en',
    locales: ENABLED,
    localeQuery: false,
  }

  it('passes the canonical through verbatim rather than composing one', () => {
    const seo = buildEventSeo({ ...base, event: makeEvent() })
    expect(seo.canonical).toBe(PATH_CANONICAL)
    expect(seo.openGraph['og:url']).toBe(PATH_CANONICAL)
  })

  // All three spellings of the page's own URL have to move together, or a host
  // publishes a `<head>` describing two pages (#1343).
  it('moves og:url and the JSON-LD url onto the `?locale=` page with the canonical', () => {
    const seo = buildEventSeo({ ...base, event: makeEvent(), locale: 'fr', localeQuery: true })
    const expected = `${PATH_CANONICAL}?locale=fr`
    expect(seo.canonical).toBe(expected)
    expect(seo.openGraph['og:url']).toBe(expected)
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph[0].url).toBe(expected)
  })

  it('renders the description as plain-text paragraphs, never HTML', () => {
    const event = makeEvent({
      description: plainTextToLexical('First block.\nSecond block.') as Event['description'],
    })
    const seo = buildEventSeo({ ...base, event })
    if (seo.type !== 'event') throw new Error('expected an event')
    expect(seo.content.paragraphs).toEqual(['First block.', 'Second block.'])
    expect(JSON.stringify(seo.content)).not.toContain('<')
  })

  it('falls back to schedule and address when a class has no description of its own', () => {
    const seo = buildEventSeo({ ...base, event: makeEvent() })
    expect(seo.description).toBe(
      'Every week on Saturday at 9:26 AM · 12 Broad Street, London, Greater London, United Kingdom W1 2AB',
    )
  })

  it('bounds the meta description without losing the full text', () => {
    const long = 'Meditation and self-realisation, every week. '.repeat(10)
    const seo = buildEventSeo({
      ...base,
      event: makeEvent({ description: plainTextToLexical(long) as Event['description'] }),
    })
    if (seo.type !== 'event') throw new Error('expected an event')
    expect(seo.description!.length).toBeLessThanOrEqual(160)
    expect(seo.content.paragraphs.join(' ').length).toBeGreaterThan(160)
  })

  it('describes an online class as a VirtualLocation with no postal address', () => {
    const event = makeEvent({
      eventType: 'online',
      onlineUrl: 'https://meet.example/abc',
      address: undefined,
    })
    const seo = buildEventSeo({ ...base, event })
    if (seo.type !== 'event') throw new Error('expected an event')
    expect(seo.content.address).toBeNull()
    expect(seo.content.onlineUrl).toBe('https://meet.example/abc')
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph[0].eventAttendanceMode).toBe('https://schema.org/OnlineEventAttendanceMode')
    expect(graph[0].location).toEqual({
      '@type': 'VirtualLocation',
      url: 'https://meet.example/abc',
    })
  })

  it('emits a Place with coordinates for an offline class', () => {
    const seo = buildEventSeo({ ...base, event: makeEvent() })
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph[0].location).toMatchObject({
      '@type': 'Place',
      name: 'Friends Meeting House',
      address: { '@type': 'PostalAddress', addressLocality: 'London', postalCode: 'W1 2AB' },
      geo: { '@type': 'GeoCoordinates', latitude: 51.5, longitude: -0.12 },
    })
  })

  it('translates the recurrence into a schema.org Schedule', () => {
    const seo = buildEventSeo({ ...base, event: makeEvent() })
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph[0].eventSchedule).toMatchObject({
      '@type': 'Schedule',
      repeatFrequency: 'P1W',
      byDay: ['https://schema.org/Saturday'],
      startTime: '09:26',
      endTime: '20:30',
      scheduleTimezone: 'Asia/Calcutta',
    })
  })

  // A dormant class is hidden from the admin schedule tab and skipped by the
  // expiry job. Reporting its stored schedule here would make this the one
  // surface claiming it still runs.
  it('reports no schedule for a dormant class', () => {
    const seo = buildEventSeo({ ...base, event: makeEvent({ inactive: true }) })
    if (seo.type !== 'event') throw new Error('expected an event')
    expect(seo.content.schedule).toMatchObject({ oneLine: '', startDate: null, inactive: true })
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph[0]).not.toHaveProperty('eventSchedule')
    expect(graph[0]).not.toHaveProperty('startDate')
  })

  it('closes the breadcrumb trail with the event itself', () => {
    const seo = buildEventSeo({
      ...base,
      event: makeEvent(),
      breadcrumbs: [...breadcrumbs, { name: 'Evening Meditation', route: base.route, url: null }],
    })
    expect(seo.breadcrumbs.at(-1)).toEqual({
      name: 'Evening Meditation',
      route: '/gb/london/1204',
      url: null,
    })
  })
})

describe('buildRegionSeo', () => {
  const card: AtlasSeoEventCard = eventCard(makeEvent(), {
    route: '/gb/london/1204',
    url: `${PATH_CANONICAL}/1204`,
  })

  const base = {
    id: 88,
    name: 'London',
    subtitle: null,
    level: 'city',
    route: '/gb/london',
    webUrl: PATH_CANONICAL,
    breadcrumbs,
    events: [card],
    eventCount: 1,
    locale: 'en' as const,
    ownerLanguage: 'en',
    locales: ENABLED,
    localeQuery: false,
  }

  // Region names collide across the tree — Georgia the country and Georgia the
  // US state are both in this data — so a bare name is a title a search engine
  // cannot tell apart either.
  it('qualifies the title with the root ancestor', () => {
    expect(buildRegionSeo(base).title).toBe('London, United Kingdom')
  })

  it('does not repeat a country’s own name back at it', () => {
    expect(
      buildRegionSeo({
        ...base,
        name: 'United Kingdom',
        level: 'country',
        breadcrumbs: [breadcrumbs[0]],
      }).title,
    ).toBe('United Kingdom')
  })

  // Deliberate: a region carries no description in the CMS, and an invented
  // English sentence would land in a Dutch site's <head>.
  it('emits no description, and no og:description with it', () => {
    const seo = buildRegionSeo(base)
    expect(seo.description).toBeNull()
    expect(seo.openGraph['og:description']).toBeUndefined()
  })

  it('reports the true class total even when the list is capped', () => {
    const seo = buildRegionSeo({ ...base, eventCount: 137 })
    if (seo.type !== 'region') throw new Error('expected a region')
    expect(seo.content.eventCount).toBe(137)
    expect(seo.content.events).toHaveLength(1)
    const list = (seo.jsonLdGraph['@graph'] as Record<string, never>[]).find(
      (node) => node['@type'] === 'ItemList',
    )
    expect(list?.numberOfItems).toBe(137)
  })

  it('types the place node by region level', () => {
    const typeOf = (level: string) =>
      (buildRegionSeo({ ...base, level }).jsonLdGraph['@graph'] as Record<string, never>[])[0][
        '@type'
      ]
    expect(typeOf('country')).toBe('Country')
    expect(typeOf('region')).toBe('AdministrativeArea')
    expect(typeOf('city')).toBe('City')
    expect(typeOf('venue')).toBe('Place')
  })

  it('omits the ItemList entirely when a region lists nothing', () => {
    const seo = buildRegionSeo({ ...base, events: [], eventCount: 0 })
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph.some((node) => node['@type'] === 'ItemList')).toBe(false)
  })

  it('spells og:locale the way Open Graph does', () => {
    expect(buildRegionSeo({ ...base, locale: 'pt-BR' }).openGraph['og:locale']).toBe('pt_BR')
  })

  it('moves og:url and the JSON-LD url onto the `?locale=` page with the canonical', () => {
    const seo = buildRegionSeo({ ...base, locale: 'fr', localeQuery: true })
    const expected = `${PATH_CANONICAL}?locale=fr`
    expect(seo.canonical).toBe(expected)
    expect(seo.openGraph['og:url']).toBe(expected)
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph[0].url).toBe(expected)
  })
})

describe('buildRootSeo', () => {
  const base = {
    title: 'Free Meditation Classes',
    description: 'Find a free weekly meditation class near you, taught by local volunteers.',
    webUrl: 'https://sahajayoga.nl/locatelessons/',
    locale: 'en' as const,
    ownerLanguage: 'en',
    locales: ENABLED,
    localeQuery: false,
  }

  // `/search` and `/` describe one page, so both must answer with one
  // normalized route — a host comparing it against its canonical has to see
  // the two agree.
  it('normalizes the route and carries no document id', () => {
    const seo = buildRootSeo(base)
    expect(seo.type).toBe('root')
    expect(seo.route).toBe('/')
    expect(seo.id).toBeNull()
  })

  it('describes the atlas as a WebSite, not a Place or an Event', () => {
    const graph = buildRootSeo(base).jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph).toHaveLength(1)
    expect(graph[0]['@type']).toBe('WebSite')
    expect(graph[0].url).toBe(base.webUrl)
    expect(graph[0].name).toBe(base.title)
  })

  // A trail of one rung tells a crawler nothing it does not already have,
  // which is the rule every other route follows too.
  it('emits no breadcrumbs at all', () => {
    const seo = buildRootSeo(base)
    expect(seo.breadcrumbs).toEqual([])
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph.some((node) => node['@type'] === 'BreadcrumbList')).toBe(false)
  })

  // Deliberate, and the whole reason this copy is localized: an English
  // sentence in a Dutch site's <head> is worse than no sentence at all.
  it('omits the description, and og:description with it, when a locale has none', () => {
    const seo = buildRootSeo({ ...base, description: null, locale: 'nl' })
    expect(seo.description).toBeNull()
    expect(seo.openGraph['og:description']).toBeUndefined()
    if (seo.type !== 'root') throw new Error('expected the root')
    expect(seo.content.paragraphs).toEqual([])
  })

  it('carries the description into the body content a host renders', () => {
    const seo = buildRootSeo(base)
    if (seo.type !== 'root') throw new Error('expected the root')
    expect(seo.content.paragraphs).toEqual([base.description])
    expect(seo.openGraph['og:description']).toBe(base.description)
  })

  // The bound is on the `<meta>` value alone, as it is for an event — the CMS
  // limit on `root_description` is advisory, so a longer one must still render
  // whole as body copy rather than visibly cut off.
  it('bounds the meta description without truncating the body copy', () => {
    const long = 'word '.repeat(60).trim()
    const seo = buildRootSeo({ ...base, description: long })
    expect(seo.description?.length).toBeLessThanOrEqual(160)
    expect(seo.description?.endsWith('…')).toBe(true)
    if (seo.type !== 'root') throw new Error('expected the root')
    expect(seo.content.paragraphs).toEqual([long])
  })

  it('publishes the same hreflang cluster a region gets', () => {
    const seo = buildRootSeo(base)
    expect(seo.alternates.map((row) => row.hreflang)).toEqual([...ENABLED, 'x-default'])
    expect(seo.alternates.at(-1)?.href).toBe(base.webUrl)
  })

  // The root's own copy IS per locale (`./rootStrings`), so this is the one
  // route where the `?locale=` page differs in more than the widget's chrome.
  it('moves og:url and the JSON-LD url onto the `?locale=` page with the canonical', () => {
    const seo = buildRootSeo({ ...base, locale: 'fr', localeQuery: true })
    const expected = `${base.webUrl}?locale=fr`
    expect(seo.canonical).toBe(expected)
    expect(seo.openGraph['og:url']).toBe(expected)
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph[0].url).toBe(expected)
  })

  it('drops the hreflang cluster when no canonical could be published', () => {
    const seo = buildRootSeo({ ...base, webUrl: null })
    expect(seo.alternates).toEqual([])
    expect(seo.openGraph['og:url']).toBeUndefined()
    const graph = seo.jsonLdGraph['@graph'] as Record<string, never>[]
    expect(graph[0].url).toBeUndefined()
  })
})
