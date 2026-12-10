/**
 * The canonical Atlas URL contract (#634).
 *
 * The table is not written here — it is read from
 * `src/lib/atlas/atlas-url-contract.json`, the fixture SahajCloud,
 * SahajAtlasWeb and SahajAtlasWordpress all assert against. Three repos
 * building, parsing and routing the same URL is exactly the kind of agreement
 * that rots silently, so the cases live in data one repo can copy from another
 * rather than in three hand-maintained test files.
 */
import { describe, expect, it } from 'vitest'

import { slugify } from '@/fields/slugify'
import contract from '@/lib/atlas/atlas-url-contract.json'
import { RESERVED_SEGMENTS } from '@/lib/atlas/reservedSegments'
import type { CanonicalTarget } from '@/lib/atlas/canonicalUrl'
import {
  ATLAS_QUERY_PARAM,
  buildCanonicalUrl,
  canonicalMountUrl,
  canonicalTargetForHost,
  canonicalUrlBase,
  WORLD_ROUTE,
} from '@/lib/atlas/canonicalUrl'

interface ContractCase {
  name: string
  target: CanonicalTarget
  webPath: string
  expected: string | null
}

const cases = contract.cases as ContractCase[]

describe('atlas-url-contract fixture', () => {
  it('is the shape the other two repos read', () => {
    expect(contract.version).toBe(3)
    expect(contract.queryParam).toBe(ATLAS_QUERY_PARAM)
    expect(contract.worldRoute).toBe(WORLD_ROUTE)
    expect(cases.length).toBeGreaterThan(0)
  })

  // The widget keeps its own `RESERVED_SLUGS` and the plugin its own list. Each
  // pins that copy against this field, so a word added on one side reds the
  // other two instead of waiting for someone to notice the prose.
  it('carries the route words, which this repo asserts its own set against', () => {
    expect(contract.reservedSegments).toEqual([...RESERVED_SEGMENTS].sort())
    expect(contract.reservedSegments).toContain(WORLD_ROUTE.slice(1))
  })

  it.each(cases.map((c) => [c.name, c] as const))('%s', (_name, testCase) => {
    expect(buildCanonicalUrl(testCase.target, testCase.webPath)).toBe(testCase.expected)
  })
})

describe('buildCanonicalUrl', () => {
  const owner: CanonicalTarget = {
    origin: 'https://sahajayoga.nl',
    mount: '/locatelessons/',
    routing: 'query',
  }

  it('never emits a fragment for any fixture case', () => {
    for (const testCase of cases) {
      const url = buildCanonicalUrl(testCase.target, testCase.webPath)
      if (url !== null) expect(url).not.toContain('#')
    }
  })

  it('never emits the noindex Atlas host', () => {
    for (const testCase of cases) {
      const url = buildCanonicalUrl(testCase.target, testCase.webPath)
      if (url !== null) expect(url).not.toContain('sahajatlas')
    }
  })

  it('composes as base + encodeURI(path), which is what publicUrlFields relies on', () => {
    // `webUrl` is built by `publicUrlFields` as `base + encodeURI(webPath)`, not by calling
    // buildCanonicalUrl — so if these two ever disagreed, the collection fields
    // would emit something no test of the builder would catch.
    for (const testCase of cases) {
      // Contract v3 makes the landing route the mount page, and `/` the mount
      // page or `/world`, so neither is `base + path`. A client's own region
      // reaches `publicUrlFields` as a finished URL from `getRegionWebUrlTarget`.
      if (testCase.webPath === '/' || testCase.webPath === testCase.target.landing) continue
      const full = buildCanonicalUrl(testCase.target, testCase.webPath)
      if (full === null) continue
      expect(`${canonicalUrlBase(testCase.target)}${encodeURI(testCase.webPath)}`).toBe(full)
    }
  })

  it('keeps landing and the world list apart, in both routing modes', () => {
    const landing = { ...owner, landing: '/nl' }
    expect(buildCanonicalUrl(landing, '/nl')).toBe('https://sahajayoga.nl/locatelessons/')
    expect(buildCanonicalUrl(landing, '/')).toBe(
      'https://sahajayoga.nl/locatelessons/?atlas=/world',
    )
    expect(buildCanonicalUrl({ ...landing, routing: 'path', mount: '/locatelessons' }, '/')).toBe(
      'https://sahajayoga.nl/locatelessons/world',
    )
  })

  it('appends a numeric event id as a further path segment', () => {
    expect(buildCanonicalUrl(owner, '/nl/amsterdam/1204')).toBe(
      'https://sahajayoga.nl/locatelessons/?atlas=/nl/amsterdam/1204',
    )
  })

  it('refuses a mount that is a full URL rather than a path', () => {
    expect(buildCanonicalUrl({ ...owner, mount: 'https://elsewhere.example' }, '/nl')).toBeNull()
  })
})

/**
 * A slug keeps its native letters, lowercased, so `slugPattern` is a Unicode
 * pattern, and every slug `slugify` makes must satisfy it: a parser in
 * SahajAtlasWeb or the WordPress plugin judges a request by it.
 */
describe('slug charset', () => {
  const SLUG_PATH = new RegExp(contract.slugPattern, 'u')

  it.each(['Universität Trier', 'София', 'Մաս 1. Ուղիներ', 'مدیتیشن چیست؟', '冥想', 'Georgia'])(
    'a slug made from %j matches slugPattern',
    (name) => {
      expect(SLUG_PATH.test(`/${slugify(name)}`)).toBe(true)
    },
  )

  it.each(['/nl/Amsterdam', '/nl/amster dam', '/nl/a?b', '/nl/a%20b', '/nl/'])(
    'rejects %s',
    (path) => {
      expect(SLUG_PATH.test(path)).toBe(false)
    },
  )
})

/**
 * A verified host only becomes a public origin if it is a *bare* host.
 *
 * `CANONICAL_DOMAIN_PATTERN` declares that rule and the `canonical.verification`
 * JSON schema enforces it on `payload.update` — but the VerifyEmbeds job writes
 * that column with a raw `pool.query`, so the schema never runs on the job's
 * write, and `splitMountKey` records `url.host`, which keeps a port.
 *
 * Before #634 that was inert: the value only rendered an admin sample. This
 * ticket is what puts it in a public canonical URL, so the check has to hold
 * here rather than be assumed upstream.
 */
describe('canonicalTargetForHost rejects anything that is not a bare host', () => {
  it('accepts a bare host', () => {
    expect(canonicalTargetForHost({ domain: 'sahajayoga.nl', mount: '/x/' }, 'query')).toEqual({
      origin: 'https://sahajayoga.nl',
      mount: '/x/',
      routing: 'query',
    })
  })

  it('defaults an absent mount', () => {
    expect(canonicalTargetForHost({ domain: 'sahajayoga.nl' }, 'query')).toEqual({
      origin: 'https://sahajayoga.nl',
      mount: '/',
      routing: 'query',
    })
  })

  /**
   * Routing is a separate, required argument (#644), so a host record's own
   * `routing` key — the widget's self-report — cannot reach the builder by
   * being spread in. The caller has to say where its verdict came from.
   */
  it('takes routing from its argument, never from the host record', () => {
    const selfReport = { domain: 'sahajayoga.nl', mount: '/map', routing: 'path' as const }
    expect(canonicalTargetForHost(selfReport, 'query')?.routing).toBe('query')
  })

  // The realistic one: the origin check compares port-stripped hostnames, so a
  // mount of `https://example.org:8080/` passes that gate and is recorded with
  // its port intact.
  it.each([
    'example.org:8080',
    'example.org/path',
    'https://example.org',
    'user@example.org',
    'exa mple.org',
    '*.example.org',
    '',
  ])('refuses %j', (domain) => {
    expect(canonicalTargetForHost({ domain, mount: '/' }, 'query')).toBeNull()
  })

  it('refuses a missing domain rather than emitting https://undefined', () => {
    expect(canonicalTargetForHost({ domain: undefined as unknown as string }, 'query')).toBeNull()
  })
})

/**
 * The atlas root's canonical (#739) — the mount page itself, with no route
 * appended. The endpoint publishes this for `/` and every bare view route.
 */
describe('canonicalMountUrl', () => {
  // Routing mode describes how a route *below* the root is expressed. With no
  // route to express, both shapes are the same page — which the signature now
  // states by taking no `routing` at all. A full target still passes, since
  // that is what every caller holds.
  it('ignores the routing mode a caller hands it', () => {
    const asQuery: CanonicalTarget = {
      origin: 'https://sahajayoga.nl',
      mount: '/locatelessons/',
      routing: 'query',
    }
    const asPath: CanonicalTarget = { ...asQuery, routing: 'path' }
    expect(canonicalMountUrl(asQuery)).toBe('https://sahajayoga.nl/locatelessons/')
    expect(canonicalMountUrl(asPath)).toBe(canonicalMountUrl(asQuery))
  })

  // `/locatelessons/` and `/locatelessons` are different URLs, and the mount
  // records the one the verified embed actually lives on.
  it('preserves the mount’s trailing slash', () => {
    expect(canonicalMountUrl({ origin: 'https://x.example', mount: '/map' })).toBe(
      'https://x.example/map',
    )
    expect(canonicalMountUrl({ origin: 'https://x.example', mount: '/map/' })).toBe(
      'https://x.example/map/',
    )
  })

  it('keeps a query string that is part of the page’s own address', () => {
    // `/?p=42` is how some hosts address a page. It is the mount, not a route
    // we are appending to, so it survives whole.
    expect(canonicalMountUrl({ origin: 'https://host.example', mount: '/?p=42' })).toBe(
      'https://host.example/?p=42',
    )
  })

  it('treats an empty mount as the site root', () => {
    expect(canonicalMountUrl({ origin: 'https://x.example/', mount: '' })).toBe(
      'https://x.example/',
    )
  })

  it.each([
    ['a mount that is not a path', { origin: 'https://x.example', mount: 'map' }],
    ['a fragment in the mount', { origin: 'https://x.example', mount: '/map#top' }],
    ['whitespace in the mount', { origin: 'https://x.example', mount: '/ma p' }],
    ['a missing origin', { origin: '', mount: '/map' }],
    ['a query in the origin', { origin: 'https://x.example?a=1', mount: '/map' }],
  ])('refuses %s rather than publishing it', (_label, target) => {
    expect(canonicalMountUrl(target)).toBeNull()
  })

  // `canonicalUrlBase` now builds on this, so the refusals above are its
  // refusals too — one definition of "a host and mount we will publish",
  // where the two functions previously carried a copy each.
  it('is the prefix canonicalUrlBase composes onto', () => {
    const target: CanonicalTarget = {
      origin: 'https://sahajayoga.nl',
      mount: '/locatelessons/',
      routing: 'query',
    }
    expect(canonicalUrlBase(target)).toBe(`${canonicalMountUrl(target)}?${ATLAS_QUERY_PARAM}=`)
    expect(canonicalUrlBase({ ...target, mount: '/ma p' })).toBeNull()
  })
})
