import type { AtlasSitemapResolution } from '../../src/endpoints/atlas/sitemap/resolve'

import { describe, expect, it } from 'vitest'

import { wixSitemapEntry } from '../../src/endpoints/atlas/wix/contract'
import { wixSitemapEntries } from '../../src/endpoints/atlas/wix/shape'

/**
 * Which of a client's owned URLs reach a Wix sitemap, and how they are spelled.
 *
 * ⚠ **Fixture pre-mortem.** `resolution` is the real `AtlasSitemapResolution` — `urls`
 * of `AtlasSitemapUrl` rows, `titleByRoute` keyed on `route`, built from each document's
 * own `webPath` (`src/endpoints/atlas/sitemap/resolve.ts`), so a drift fails `tsc`.
 */

const resolution = (
  urls: AtlasSitemapResolution['urls'],
  titles: Record<string, string> = {},
  mountRoute: string | null = null,
): AtlasSitemapResolution => ({
  urls,
  titleByRoute: new Map(Object.entries(titles)),
  mountRoute,
  mainLocale: 'en',
})

const row = (route: string, host = 'sahajayoga.ca', locale = 'en') => ({
  loc: `https://${host}/classes${route}`,
  lastmod: '2026-10-01T00:00:00.000Z',
  route,
  locale,
})

describe('wixSitemapEntries', () => {
  it('spells the client’s own region as the prefix alone, whatever its mount path', () => {
    const entries = wixSitemapEntries({
      resolution: resolution([row('/ca'), row('/ca/ontario')], {}, '/ca'),
      prefix: 'free-classes',
      hosts: ['sahajayoga.ca'],
    })
    expect(entries.map((entry) => entry.url)).toEqual(['/free-classes', '/free-classes/ca/ontario'])
  })

  it('spells each url relative to the site root, with the router prefix', () => {
    const entries = wixSitemapEntries({
      resolution: resolution([row('/ca/ontario')], { '/ca/ontario': 'Ontario' }),
      prefix: 'free-classes',
      hosts: ['sahajayoga.ca', 'www.sahajayoga.ca'],
    })
    expect(entries).toEqual([
      { url: '/free-classes/ca/ontario', title: 'Ontario', lastmod: '2026-10-01T00:00:00.000Z' },
    ])
  })

  it('carries every row’s lastmod, and the contract refuses an entry without one (#1427)', () => {
    const entries = wixSitemapEntries({
      resolution: resolution([
        row('/ca/ontario'),
        { ...row('/ca/quebec'), lastmod: '2026-11-02T00:00:00.000Z' },
      ]),
      prefix: 'free-classes',
      hosts: ['sahajayoga.ca'],
    })
    expect(entries.map((entry) => entry.lastmod)).toEqual([
      '2026-10-01T00:00:00.000Z',
      '2026-11-02T00:00:00.000Z',
    ])
    const { lastmod: _lastmod, ...undated } = entries[0]
    expect(wixSitemapEntry.safeParse(entries[0]).success).toBe(true)
    expect(wixSitemapEntry.safeParse(undated).success).toBe(false)
  })

  it('drops a page on another host, however it got into the answer', () => {
    // A shared key or a mis-set site; Wix would republish it as this site's own
    // page. The www twin is the same site, and stays.
    const entries = wixSitemapEntries({
      resolution: resolution([
        row('/ca/ontario'),
        row('/ca/quebec', 'www.sahajayoga.ca'),
        row('/nl/amsterdam', 'sahajayoga.nl'),
      ]),
      prefix: 'free-classes',
      hosts: ['sahajayoga.ca', 'www.sahajayoga.ca'],
    })
    expect(entries.map((entry) => entry.url)).toEqual([
      '/free-classes/ca/ontario',
      '/free-classes/ca/quebec',
    ])
  })

  it('lists the main page’s rows alone, since another language is outside the prefix', () => {
    const entries = wixSitemapEntries({
      resolution: resolution([row('/ca/ontario'), row('/ca/ontario', 'sahajayoga.ca', 'fr')]),
      prefix: 'free-classes',
      hosts: ['sahajayoga.ca'],
    })
    expect(entries.map((entry) => entry.url)).toEqual(['/free-classes/ca/ontario'])
  })

  it('answers nothing at all for a client with no canonical host yet', () => {
    expect(
      wixSitemapEntries({
        resolution: resolution([row('/ca/ontario')]),
        prefix: 'free-classes',
        hosts: [],
      }),
    ).toEqual([])
  })

  it('falls back to the route rather than an empty title', () => {
    const entries = wixSitemapEntries({
      resolution: resolution([row('/ca/ontario')]),
      prefix: 'free-classes',
      hosts: ['sahajayoga.ca', 'www.sahajayoga.ca'],
    })
    expect(entries[0].title).toBe('/ca/ontario')
  })
})
