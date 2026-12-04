import type { AtlasSeoDocument } from '../../src/endpoints/atlas/seo/seoDocument'

import { describe, expect, it } from 'vitest'

import {
  isProbePath,
  normalizeAtlasPath,
  routeRelation,
  WIX_CACHE_SECONDS,
  wixLinks,
  wixMetaTags,
  wixNotFound,
  wixRouteAnswer,
  wixStructuredData,
} from '../../src/endpoints/atlas/wix/shape'
import { PROBE_SEGMENT_PREFIX } from '../../src/lib/clients/verification'

/**
 * The Wix serializer's shape, independent of any read.
 *
 * `tests/unit/wix-route-body.spec.ts` covers the markup half, and
 * `tests/int/atlas-wix.int.spec.ts` the two handlers end to end.
 */

const GRAPH = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Event', name: 'Meditation & <you>' },
    { '@type': 'BreadcrumbList', itemListElement: [] },
  ],
}

const CANONICAL = 'https://sahajayoga.ca/classes/ca/ontario'

/**
 * The cluster `/api/atlas/seo` answers for this page, with `en` and `fr`
 * enabled on `sy-atlas-config` and the owning service publishing in English:
 * the owner's language at the bare canonical, every other language at
 * `?locale=` (#1343). Verified against `canonicalLinks` in
 * `tests/unit/atlas-seo-document.spec.ts`, which owns that rule.
 */
const ALTERNATES = [
  { hreflang: 'en', href: CANONICAL },
  { hreflang: 'fr', href: `${CANONICAL}?locale=fr` },
  { hreflang: 'x-default', href: CANONICAL },
]

const regionAnswer = (overrides: Partial<AtlasSeoDocument> = {}): AtlasSeoDocument =>
  ({
    type: 'region',
    id: 7,
    route: '/ca/ontario',
    locale: 'en',
    title: 'Free meditation classes in Ontario',
    description: 'Twelve classes.',
    canonical: CANONICAL,
    alternates: ALTERNATES,
    openGraph: { 'og:title': 'Ontario', 'og:type': 'website' },
    jsonLdGraph: GRAPH,
    breadcrumbs: [],
    content: { name: 'Ontario', subtitle: null, level: 'region', events: [], eventCount: 0 },
    ...overrides,
  }) as AtlasSeoDocument

describe('wixStructuredData', () => {
  it('is the graph /api/atlas/seo serializes, node for node', () => {
    // Both surfaces read one graph, so there is nothing here that can disagree
    // with what the published endpoint escapes — the point of taking objects.
    expect(wixStructuredData(GRAPH)).toEqual(
      GRAPH['@graph'].map((node) => ({ '@context': GRAPH['@context'], ...node })),
    )
  })
})

describe('wixMetaTags', () => {
  it('puts description and robots in metaTags, where Wix reads them', () => {
    const tags = wixMetaTags(regionAnswer(), true)
    expect(tags).toContainEqual({ name: 'description', content: 'Twelve classes.' })
    expect(tags).toContainEqual({ name: 'robots', content: 'noindex' })
  })

  it('omits robots unless the page is unindexed', () => {
    expect(wixMetaTags(regionAnswer(), false)).not.toContainEqual(
      expect.objectContaining({ name: 'robots' }),
    )
  })

  it('omits an absent description rather than sending it empty', () => {
    const tags = wixMetaTags(regionAnswer({ description: null }), false)
    expect(tags).not.toContainEqual(expect.objectContaining({ name: 'description' }))
  })

  it('keys Open Graph on property, not name', () => {
    expect(wixMetaTags(regionAnswer(), false)).toContainEqual({
      property: 'og:title',
      content: 'Ontario',
    })
  })
})

describe('wixLinks', () => {
  it('is empty for a self-canonical, so Wix writes its own', () => {
    expect(wixLinks(regionAnswer(), true)).toEqual([])
  })

  // A Wix Multilingual site serves each language under its own path prefix, so
  // a `?locale=` URL names a page it does not answer — and publishing one as an
  // alternate submits a 404 to a crawler.
  it('publishes the canonical and only the alternates this site serves', () => {
    expect(wixLinks(regionAnswer(), false)).toEqual([
      { rel: 'canonical', href: CANONICAL },
      { rel: 'alternate', href: CANONICAL, hreflang: 'en' },
      { rel: 'alternate', href: CANONICAL, hreflang: 'x-default' },
    ])
  })

  it('is empty when there is no canonical to publish', () => {
    expect(wixLinks(regionAnswer({ canonical: null }), false)).toEqual([])
  })
})

describe('wixRouteAnswer', () => {
  it('renders a route the host is already serving', () => {
    const answer = wixRouteAnswer({
      seo: regionAnswer(),
      relation: 'exact',
      noindex: false,
      selfCanonical: true,
    })
    expect(answer.status).toBe(200)
    expect(answer.redirect).toBeNull()
    expect(answer.data?.bodyHtml).toContain('Ontario')
    expect(answer.cacheSeconds).toBe(WIX_CACHE_SECONDS)
  })

  it('redirects to the route the document actually lives at, as an atlas route', () => {
    const answer = wixRouteAnswer({
      seo: regionAnswer(),
      relation: 'moved',
      noindex: false,
      selfCanonical: false,
    })
    expect(answer.status).toBe(301)
    // Never a URL, and never prefixed — the router owns its prefix.
    expect(answer.redirect).toBe('/ca/ontario')
    expect(answer.data).toBeNull()
  })

  it('renders a view route rather than redirecting the widget own deep link', () => {
    const answer = wixRouteAnswer({
      seo: regionAnswer(),
      relation: 'view',
      noindex: false,
      selfCanonical: false,
    })
    expect(answer.status).toBe(200)
    // And publishes the canonical, so a crawler folds the view into the page.
    expect(answer.head.links[0]).toEqual({ rel: 'canonical', href: CANONICAL })
  })

  it('renders no page on a 404', () => {
    expect(wixNotFound()).toMatchObject({ status: 404, redirect: null, data: null })
  })
})

describe('normalizeAtlasPath', () => {
  it('spells a route the way webPath does', () => {
    expect(normalizeAtlasPath('/ca/ontario/')).toBe('/ca/ontario')
    expect(normalizeAtlasPath('ca/ontario')).toBe('/ca/ontario')
    expect(normalizeAtlasPath('//ca//ontario//')).toBe('/ca/ontario')
  })

  it('answers / for nothing at all', () => {
    expect(normalizeAtlasPath('/')).toBe('/')
    expect(normalizeAtlasPath('')).toBe('/')
  })
})

describe('isProbePath', () => {
  it('recognises the prefix the routing probe actually writes', () => {
    expect(isProbePath(`/${PROBE_SEGMENT_PREFIX}a1b2c3`)).toBe(true)
  })

  it('recognises it under a mount with trailing segments', () => {
    expect(isProbePath(`/classes/${PROBE_SEGMENT_PREFIX}a1b2c3`)).toBe(true)
  })

  it('leaves a real route alone', () => {
    expect(isProbePath('/ca/ontario')).toBe(false)
    expect(isProbePath('/sahaj-atlas')).toBe(false)
  })
})

describe('routeRelation', () => {
  it('is exact for the same address', () => {
    expect(routeRelation('/ca/ontario', '/ca/ontario')).toBe('exact')
  })

  it('is a view when the difference is one of the widget routed views', () => {
    expect(routeRelation('/ca/ontario/calendar', '/ca/ontario')).toBe('view')
    expect(routeRelation('/ca/ontario/1204/register', '/ca/ontario/1204')).toBe('view')
    // A bare view of the root is still the root.
    expect(routeRelation('/search', '/')).toBe('view')
  })

  it('is moved for a legacy prefix', () => {
    expect(routeRelation('/events/1204', '/ca/ontario/1204')).toBe('moved')
  })

  it('is moved for stale ancestry or a re-slugged country', () => {
    expect(routeRelation('/canada/ontario', '/ca/ontario')).toBe('moved')
  })

  // `parseAtlasRoute` composes, so a decomposed address resolves to the region.
  // Through `normalizeAtlasPath`, which leaves the arrival spelling alone, that
  // address is what sends the visitor on to the one canonical (#1274). Compose
  // there and this answers `exact`, serving the document at both spellings.
  it('is moved for another Unicode spelling of the resolved slug', () => {
    const arrived = normalizeAtlasPath('/de/universita\u0308t-trier')
    expect(routeRelation(arrived, '/de/universit\u00e4t-trier')).toBe('moved')
  })
})
