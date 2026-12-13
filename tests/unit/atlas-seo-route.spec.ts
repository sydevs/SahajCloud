import { describe, expect, it } from 'vitest'

import { MAX_ATLAS_ROUTE_LENGTH, parseAtlasRoute } from '../../src/endpoints/atlas/seo/atlasRoute'

/**
 * Route parsing for `GET /api/atlas/seo` (#645).
 *
 * The rule under test is not ours alone — it is the widget's `resolveStack`
 * applied to the same `?atlas=` string. A host that renders a route server-side
 * and the widget that upgrades over it must agree on which document that route
 * names, so the cases below are written as "what does the widget do with this",
 * not "what did we happen to implement".
 */
describe('parseAtlasRoute', () => {
  it('names the world list for `/world`, a reserved word that is not dropped', () => {
    expect(parseAtlasRoute('/world')).toEqual({ kind: 'root', world: true })
    expect(parseAtlasRoute('/world/search')).toEqual({ kind: 'root', world: true })
    expect(parseAtlasRoute('/')).toEqual({ kind: 'root' })
    expect(parseAtlasRoute('/gb/world')).toEqual({ kind: 'region', slug: 'gb' })
  })

  describe('region routes', () => {
    it.each([
      ['/gb', 'gb'],
      ['/gb/london', 'london'],
      ['/belgium/flanders/antwerp/downtown-hall', 'downtown-hall'],
      // Extra and trailing slashes are the caller's formatting, not structure.
      ['/gb/london/', 'london'],
      ['//gb//london', 'london'],
      ['gb/london', 'london'],
    ])('resolves %s to the region slug %s', (route, slug) => {
      expect(parseAtlasRoute(route)).toEqual({ kind: 'region', slug })
    })

    // Ancestry is exactly the part of a URL that goes stale — a region moved in
    // the tree, or a country re-slugged to its ISO code (#556). Ignoring it
    // keeps an old inbound link resolving. The answer's canonical corrects it.
    it('keys on the terminal slug alone, whatever ancestry precedes it', () => {
      expect(parseAtlasRoute('/wrong/legacy/chain/london')).toEqual({
        kind: 'region',
        slug: 'london',
      })
    })

    it('decodes percent-encoded segments, because an address bar stores them encoded', () => {
      // The stored `slug` holds the decoded value, so a route arriving from a
      // URL bar has to be decoded before it can match.
      expect(parseAtlasRoute('/be/li%C3%A8ge')).toEqual({ kind: 'region', slug: 'liège' })
    })

    it('leaves a malformed escape alone rather than throwing', () => {
      expect(parseAtlasRoute('/gb/100%')).toEqual({ kind: 'region', slug: '100%' })
    })

    // Once place slugs carry native letters, the same word has two spellings,
    // and the two sibling parsers both compose to NFC — the widget's `safeDecode`
    // (sydevs/SahajAtlasWeb `src/lib/shape/path.ts`) and We Meditate's
    // `canonicalAtlasRoute`. A route arriving in NFD has to name the same region
    // here, or a host's canonical describes a document its body does not.
    describe('decomposed (NFD) spellings', () => {
      const nfc = 'universit\u00e4t-trier'
      const nfd = 'universita\u0308t-trier'

      it('spells one word two ways, so the cases below cannot go vacuous', () => {
        expect(nfd).not.toBe(nfc)
        expect(nfd.normalize('NFC')).toBe(nfc)
      })

      it.each([
        ['raw NFC', nfc],
        ['raw NFD', nfd],
        ['percent-encoded NFC', 'universit%C3%A4t-trier'],
        ['percent-encoded NFD', 'universita%CC%88t-trier'],
      ])('resolves a %s terminal segment to the composed slug', (_label, segment) => {
        // The stored slug is composed (`src/fields/slugify.ts`), so only the
        // composed spelling can match it.
        expect(parseAtlasRoute(`/de/trier/${segment}`)).toEqual({ kind: 'region', slug: nfc })
      })

      it('composes a segment whose escape is malformed, so one word has one answer', () => {
        // The decode throws here, so the `catch` is what composes. Left raw, a
        // malformed escape would answer one way in NFD and another in NFC.
        expect(parseAtlasRoute(`/de/100%-${nfd}`)).toEqual({
          kind: 'region',
          slug: `100%-${nfc}`,
        })
      })
    })
  })

  describe('event routes', () => {
    it('reads an all-digits terminal segment as an event id', () => {
      expect(parseAtlasRoute('/gb/london/1204')).toEqual({ kind: 'event', id: 1204 })
    })

    it('resolves an event by id alone — the region prefix is ancestry only', () => {
      // Deliberate: a stale or legacy prefix still lands on the right event, and
      // the canonical the endpoint answers with corrects the URL.
      expect(parseAtlasRoute('/507')).toEqual({ kind: 'event', id: 507 })
      expect(parseAtlasRoute('/some/wrong/chain/507')).toEqual({ kind: 'event', id: 507 })
    })

    it('refuses an id that no `int4` column could hold', () => {
      expect(parseAtlasRoute('/99999999999')).toBeNull()
      expect(parseAtlasRoute('/0')).toBeNull()
    })
  })

  describe('view and legacy segments', () => {
    it.each([
      ['/gb/london/1204/register', { kind: 'event', id: 1204 }],
      ['/gb/london/1204/share', { kind: 'event', id: 1204 }],
      ['/gb/london/online', { kind: 'region', slug: 'london' }],
      ['/gb/london/calendar', { kind: 'region', slug: 'london' }],
      // The calendar's week is its own route in the widget (sydevs/SahajAtlasWeb#576), so the
      // segment is a view like `calendar` itself and names no region.
      ['/calendar/week/gb/london', { kind: 'region', slug: 'london' }],
      ['/gb/london/WEEK', { kind: 'region', slug: 'london' }],
      // The add-a-class and suggest-a-correction panels (sydevs/SahajAtlasWeb#147).
      ['/gb/london/add', { kind: 'region', slug: 'london' }],
      ['/gb/london/1204/correct', { kind: 'event', id: 1204 }],
      ['/gb/london/CORRECT', { kind: 'region', slug: 'london' }],
      // Case-insensitive, matching the widget's own lowercased comparison.
      ['/gb/london/REGISTER', { kind: 'region', slug: 'london' }],
    ])('drops the view segment in %s', (route, expected) => {
      expect(parseAtlasRoute(route)).toEqual(expected)
    })

    it.each([
      ['/events/507', { kind: 'event', id: 507 }],
      ['/regions/gb/london', { kind: 'region', slug: 'london' }],
      ['/areas/gb', { kind: 'region', slug: 'gb' }],
      ['/venues/gb/london', { kind: 'region', slug: 'london' }],
    ])('drops the legacy Atlas prefix in %s', (route, expected) => {
      expect(parseAtlasRoute(route)).toEqual(expected)
    })
  })

  describe('routes that resolve to the atlas root', () => {
    it.each([
      ['the atlas root', '/'],
      ['an empty string', ''],
      ['a bare search view', '/search'],
      ['a bare calendar view', '/calendar'],
      ['the calendar’s week view', '/calendar/week'],
      ['a bare filters view', '/filters'],
      ['a bare online view', '/online'],
      ['a bare share view', '/share'],
      ['a bare add view', '/add'],
      ['a bare correct view', '/correct'],
      ['several stacked view segments', '/search/filters'],
      ['nothing but legacy prefixes', '/events/areas'],
    ])('resolves %s to the root', (_label, route) => {
      // A view of the root is still the root (#739), and these are the routes
      // most hosts mount — the landing page needs metadata of its own.
      expect(parseAtlasRoute(route)).toEqual({ kind: 'root' })
    })
  })

  // "Names nothing" and "is not a route" must not collapse into one answer:
  // the first is the root, the second is still a 404 (#739).
  describe('strings that are not routes at all', () => {
    it.each([
      ['a query string spliced in', '/gb/london?utm_source=x'],
      ['a fragment', '/gb/london#!/x'],
      ['whitespace', '/gb/lon don'],
    ])('refuses %s rather than guessing which half was meant', (_label, route) => {
      expect(parseAtlasRoute(route)).toBeNull()
    })

    it('refuses a query or fragment on an otherwise empty route', () => {
      // Without this, `/?utm_source=x` would reduce to zero segments and be
      // answered as the landing page — a malformed URL given a real page.
      expect(parseAtlasRoute('/?utm_source=x')).toBeNull()
      expect(parseAtlasRoute('/#x')).toBeNull()
    })
  })

  describe('bounds', () => {
    it('refuses a route past the length ceiling', () => {
      const long = `/${'a'.repeat(MAX_ATLAS_ROUTE_LENGTH)}`
      expect(long.length).toBeGreaterThan(MAX_ATLAS_ROUTE_LENGTH)
      expect(parseAtlasRoute(long)).toBeNull()
    })

    it('refuses a route with more segments than any real one has', () => {
      // The deepest real chain is four levels plus an event id.
      expect(
        parseAtlasRoute(`/${Array.from({ length: 13 }, (_, i) => `s${i}`).join('/')}`),
      ).toBeNull()
      expect(
        parseAtlasRoute(`/${Array.from({ length: 5 }, (_, i) => `s${i}`).join('/')}`),
      ).not.toBeNull()
    })

    it('measures the cap before dropping view segments, so nonsense stays a 404', () => {
      // Filtering first would reduce this to zero segments and answer it as the
      // landing page. The cap is about how much string we will read, not about
      // what survives reading it.
      expect(parseAtlasRoute(`/${Array.from({ length: 13 }, () => 'search').join('/')}`)).toBeNull()
    })
  })
})
