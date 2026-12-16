import { describe, expect, it } from 'vitest'

import {
  classesByRegion,
  ownedRegionIds,
  sortSitemapUrls,
} from '@/endpoints/atlas/sitemap/sitemapUrls'
import type { CanonicalOwner } from '@/lib/atlas/regionOwners'
import { resolveOwnersByRegion } from '@/lib/atlas/regionOwners'

/**
 * The pure half of `GET /api/atlas/sitemap` (#650): who owns which routes,
 * which classes a place's page shows, and the row order. The database-backed half — that
 * every `loc` matches what `/api/atlas/seo` returns as `canonical` — is in
 * `tests/int/atlas-sitemap.int.spec.ts`.
 */

const owner = (clientId: number, domain: string): CanonicalOwner => ({
  clientId,
  regionId: null,
  domain,
  mount: '/map',
  routing: 'path',
  language: 'en',
  pages: new Map(),
})

describe('ownedRegionIds', () => {
  // Ownership is resolved per region to its *nearest* declaring ancestor, so a
  // country-level client's sitemap must stop at the boundary of a city another
  // client owns — those pages canonically live on the other client's domain,
  // and listing them would be a sitemap advertising somebody else's site.
  it('excludes a subtree a nearer client owns', () => {
    const uk = owner(1, 'sahajayoga.org.uk')
    const london = owner(2, 'sahajayogalondon.co.uk')
    const ownerById = new Map([
      [10, uk], // United Kingdom
      [11, uk], // Manchester — nothing nearer
      [12, london], // Greater London — declared by client 2
      [13, london], // a venue beneath it, resolved to the same nearer owner
    ])

    expect(ownedRegionIds(ownerById, 1)).toEqual([10, 11])
    expect(ownedRegionIds(ownerById, 2)).toEqual([12, 13])
  })

  // The acceptance criterion behind `{ "urls": [] }`: a client with no
  // declaration is not an error case, it simply owns nothing.
  it('gives a client that owns nothing an empty list', () => {
    expect(ownedRegionIds(new Map([[10, owner(1, 'a.test')]]), 99)).toEqual([])
    expect(ownedRegionIds(new Map(), 1)).toEqual([])
  })

  it('returns ids ascending, whatever order the map iterates in', () => {
    const mine = owner(1, 'a.test')
    expect(
      ownedRegionIds(
        new Map([
          [30, mine],
          [10, mine],
          [20, mine],
        ]),
        1,
      ),
    ).toEqual([10, 20, 30])
  })
})

/**
 * The map stays sparse — the decision the ticket calls out as deciding whether
 * #652 is free. Materializing the fallback into `resolveOwnersByRegion`'s output
 * would give every unclaimed region an entry, and **absence is what expresses
 * the nearest-ancestor rule**: `ownedRegionIds` would start answering with the
 * fallback's regions for every caller.
 */
describe('the ownership map stays sparse', () => {
  const CHAINS = new Map<number, number[]>([
    [1, [1]],
    [2, [1, 2]],
    [3, [3]], // a separate root nothing declares
  ])
  const uk = owner(1, 'sahajayoga.org.uk')

  it('leaves an unclaimed region out of the resolved map entirely', () => {
    const ownerById = resolveOwnersByRegion(CHAINS, new Map([[1, uk]]))
    expect(ownerById.has(3)).toBe(false)
    expect(ownerById.size).toBe(2)
  })
})

describe('classesByRegion', () => {
  const CHAINS = new Map<number, number[]>([
    [1, [1]], // country
    [2, [1, 2]], // city
    [3, [1, 2, 3]], // venue
    [4, [1, 4]], // a city with no class
  ])

  it('counts a class at its own region and at every ancestor, and leaves an empty place out', () => {
    const hall = { id: 'hall', region: 3 }
    const city = { id: 'city', region: { id: 2 } }
    const held = classesByRegion([hall, city], CHAINS)
    expect(held.get(1)).toEqual([hall, city])
    expect(held.get(2)).toEqual([hall, city])
    expect(held.get(3)).toEqual([hall])
    expect(held.has(4)).toBe(false)
  })

  it('places no class without a region', () => {
    expect(classesByRegion([{ region: null }], CHAINS).size).toBe(0)
  })
})

describe('sortSitemapUrls', () => {
  // The list is edge-cached, so identical ownership has to serialize identically
  // — including across instances, which rules out a locale-sensitive sort.
  it('sorts by route, then locale, so unchanged ownership yields an unchanged list', () => {
    const row = (route: string, locale: string) => ({ loc: '', lastmod: '', route, locale })
    const rows = sortSitemapUrls([
      row('/nl/amsterdam/1204', 'en'),
      row('/nl', 'nl'),
      row('/nl/amsterdam', 'en'),
      row('/nl', 'en'),
    ])
    expect(rows.map(({ route, locale }) => `${route} ${locale}`)).toEqual([
      '/nl en',
      '/nl nl',
      '/nl/amsterdam en',
      '/nl/amsterdam/1204 en',
    ])
  })
})
