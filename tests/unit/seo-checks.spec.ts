import type { AtlasSeoDocument } from '../../src/endpoints/atlas/seo/seoDocument'
import type { AtlasSitemapUrl } from '../../src/endpoints/responseTypes'
import type { FetchedPage } from '../../src/lib/embedVerification/seoChecks'

import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  EMPTY_PAGE_RECORD,
  nextSeoCheckState,
  type SeoCheckResult,
} from '../../src/lib/clients/verification'
import {
  bodyProbe,
  comparePage,
  fetchPage,
  OFF_HOST,
  pageLocale,
  parsePageHtml,
  runSeoChecks,
  sameUrl,
  sampleRegion,
  siteListsUrl,
} from '../../src/lib/embedVerification/seoChecks'

/**
 * The post-install SEO checks (#1055). ⚠ **Fixture pre-mortem.** Both assumed shapes are declared
 * as the real types, so a drift is a compile error rather than a passing test about a shape nothing
 * returns: `AtlasSeoDocument`, the union in `src/endpoints/responseTypes.ts`, and `VerifiedEmbed`,
 * checked against `mapPageRecordSchema` in `src/collections/Clients/Clients.ts`.
 */

const PAGE_URL = 'https://sahajayoga.ca/classes/ca/ontario'

/** The node a region answer leads with, as `seoDocument.ts` builds it. */
const PLACE_NODE = { '@type': 'AdministrativeArea', name: 'Ontario', url: PAGE_URL }
const graphBlock = (nodes: object[]) =>
  JSON.stringify({ '@context': 'https://schema.org', '@graph': nodes })

type RegionAnswer = Extract<AtlasSeoDocument, { type: 'region' }>

const regionSeo = (
  overrides: Partial<Omit<RegionAnswer, 'content'>> & {
    content?: Partial<RegionAnswer['content']>
  } = {},
): AtlasSeoDocument => {
  const { content, ...rest } = overrides
  return {
    type: 'region',
    id: 7,
    route: '/ca/ontario',
    locale: 'en',
    title: 'Free meditation classes in Ontario',
    description: 'Twelve classes.',
    canonical: PAGE_URL,
    alternates: [],
    openGraph: {},
    jsonLdGraph: { '@context': 'https://schema.org', '@graph': [PLACE_NODE] },
    breadcrumbs: [],
    ...rest,
    content: {
      name: 'Ontario',
      subtitle: null,
      level: 'region',
      eventCount: 1,
      events: [
        {
          id: 1,
          route: '/ca/ontario/1',
          url: `${PAGE_URL}/1`,
          title: 'Thursday class',
          schedule: '',
          address: '',
          online: false,
        },
      ],
      ...content,
    },
  }
}

const pageHtml = (options: {
  title?: string | null
  canonical?: string | null
  /** `false` for none, or a block's raw text in place of the endpoint's graph. */
  jsonLd?: false | string
  body?: string
  lang?: string
}): string => {
  const title = options.title === undefined ? 'Free meditation classes in Ontario' : options.title
  const canonical = options.canonical === undefined ? PAGE_URL : options.canonical
  return (
    `<!doctype html><html${options.lang ? ` lang="${options.lang}"` : ''}><head>` +
    (title === null ? '' : `<title>${title}</title>`) +
    (canonical === null ? '' : `<link rel="canonical" href="${canonical}" />`) +
    (options.jsonLd === false
      ? ''
      : `<script type="application/ld+json">${options.jsonLd ?? graphBlock([PLACE_NODE])}</script>`) +
    `</head><body>${options.body ?? '<h1>Ontario</h1><ul><li>Thursday class</li></ul>'}</body></html>`
  )
}

describe('parsePageHtml', () => {
  it('reads the title and canonical out of the head', () => {
    const snapshot = parsePageHtml(pageHtml({}))
    expect(snapshot.title).toBe('Free meditation classes in Ontario')
    expect(snapshot.canonicals).toEqual([PAGE_URL])
    expect(snapshot.jsonLd).toEqual([JSON.parse(graphBlock([PLACE_NODE]))])
  })

  it('decodes the entities a host template escaped on the way out', () => {
    // Comparing the escaped form reports every title with an ampersand as wrong.
    expect(parsePageHtml(pageHtml({ title: 'C&ocirc;te &amp; Loire' })).title).toBe(
      'C&ocirc;te & Loire',
    )
    expect(parsePageHtml(pageHtml({ title: 'Caf&#233;' })).title).toBe('Café')
  })

  it('decodes a hex escape, which is how most serializers write an apostrophe', () => {
    // `Don&#x27;t` compared unequal to `Don't` and reported a correct page as
    // wrong — then emailed a manager about it.
    expect(parsePageHtml(pageHtml({ title: 'Don&#x27;t wait' })).title).toBe(
      'Don’t wait'.replace('’', "'"),
    )
    expect(parsePageHtml(pageHtml({ title: 'Don&#39;t wait' })).title).toBe("Don't wait")
  })

  it('decodes the ampersand last, so a double escape is not collapsed twice', () => {
    expect(parsePageHtml(pageHtml({ title: '&amp;lt;tag&amp;gt;' })).title).toBe('&lt;tag&gt;')
  })

  it('reads the canonical however the attributes are ordered or quoted', () => {
    expect(
      parsePageHtml(`<head><link href='${PAGE_URL}' rel=canonical></head>`).canonicals,
    ).toEqual([PAGE_URL])
    // `rel` is a token list.
    expect(
      parsePageHtml(`<head><link rel="Canonical alternate" href="${PAGE_URL}"></head>`).canonicals,
    ).toEqual([PAGE_URL])
    expect(
      parsePageHtml(`<head><link data-rel="canonical" rel="alternate" href="/x"></head>`)
        .canonicals,
    ).toEqual([])
  })

  it('separates the body at </head>, which is where a crawlable body has to be', () => {
    const snapshot = parsePageHtml(pageHtml({ body: '<p>Thursday class</p>' }))
    expect(snapshot.body).toContain('Thursday class')
    expect(snapshot.body).not.toContain('<title>')
  })

  it('answers null rather than throwing on a page with no head at all', () => {
    const snapshot = parsePageHtml('<p>nothing</p>')
    expect(snapshot.title).toBeNull()
    expect(snapshot.canonicals).toEqual([])
  })
})

describe('pageLocale', () => {
  const loader = (locale: string) =>
    `<script type="module" src="https://sahajatlas.com/auto.js?key=k&#038;locale=${locale}"></script>`

  it('takes the locale on the widget loader, as WordPress escapes it', () => {
    expect(pageLocale(`<html><head>${loader('nl-NL')}</head></html>`)).toBe('nl')
  })

  it('prefers the loader to <html lang>, which a theme may hard-code', () => {
    expect(pageLocale(`<html lang="en-US"><head>${loader('nl-NL')}</head></html>`)).toBe('nl')
  })

  it('takes the first of a loader list, which leads with the language of the head', () => {
    expect(pageLocale(`<html lang="nl"><head>${loader('fr,nl')}</head></html>`)).toBe('fr')
    expect(pageLocale(`<html lang="nl"><head>${loader(' ,de-AT, fr')}</head></html>`)).toBe('de')
  })

  it('resolves a loader locale as the plugin’s retries do, not as a language', () => {
    // Refused as `pt-PT` and as `pt`, the plugin asked with none and was served English.
    expect(pageLocale(`<html>${loader('pt-PT')}</html>`)).toBe('en')
    expect(pageLocale(`<html>${loader('pt-BR')}</html>`)).toBe('pt-BR')
  })

  it('reads <html lang> on a page with no loader locale, as the Wix route reads one', () => {
    expect(pageLocale(pageHtml({ lang: 'nl-NL' }))).toBe('nl')
    expect(pageLocale(pageHtml({ lang: 'pt-PT' }))).toBe('pt-BR')
  })

  it('never reads data-lang or xml:lang as the language', () => {
    expect(pageLocale('<html data-lang="de" xml:lang="de" lang="nl"></html>')).toBe('nl')
  })

  it('takes the service’s language only where the page states none', () => {
    expect(pageLocale(pageHtml({ lang: 'nl' }), 'de')).toBe('nl')
    expect(pageLocale(pageHtml({}), 'de')).toBe('de')
    expect(pageLocale(pageHtml({}))).toBe('en')
  })

  it('reads a crafted page in linear time', () => {
    // Each of these backtracked for seconds through one regex spanning tag and attribute.
    expect(pageLocale('<script src='.repeat(100_000))).toBe('en')
    expect(pageLocale(`<script ${'src='.repeat(200_000)}`)).toBe('en')
    expect(pageLocale('<html '.repeat(150_000))).toBe('en')
  })
})

describe('parsePageHtml in linear time', () => {
  it('reads a crafted head without backtracking', () => {
    const started = performance.now()
    parsePageHtml('<title>'.repeat(100_000))
    parsePageHtml(`<link ${'rel=canonical '.repeat(100_000)}`)
    parsePageHtml('<link '.repeat(150_000))
    // A script body full of `<script` is skipped past, not rescanned from each one.
    parsePageHtml(`<script type="application/ld+json">${'<script '.repeat(100_000)}</script>`)
    parsePageHtml('<script type=application/ld+json>'.repeat(50_000))
    expect(performance.now() - started).toBeLessThan(2_000)
  })
})

describe('sameUrl', () => {
  it('ignores a trailing slash and the host case, which are not a different page', () => {
    expect(sameUrl('https://A.example.org/x/', 'https://a.example.org/x')).toBe(true)
  })

  it('does not ignore the query, which is a different page', () => {
    expect(sameUrl('https://a.example.org/x?atlas=/ca', 'https://a.example.org/x')).toBe(false)
  })

  it('is false for anything unparseable', () => {
    expect(sameUrl('not a url', 'https://a.example.org/x')).toBe(false)
    expect(sameUrl(null, 'https://a.example.org/x')).toBe(false)
  })
})

describe('bodyProbe', () => {
  it('never uses the title, which a theme renders in the body too', () => {
    // A title-shaped probe passes on a page whose crawlable children never
    // arrived — the exact failure this check exists to catch.
    expect(bodyProbe(regionSeo())).toBe('Thursday class')
  })

  it('falls back to the subtitle on a region with no classes', () => {
    expect(bodyProbe(regionSeo({ content: { events: [], subtitle: 'Twelve centres' } }))).toBe(
      'Twelve centres',
    )
  })

  it('is null when there is nothing distinctive, which is skipped not failed', () => {
    expect(bodyProbe(regionSeo({ content: { events: [], subtitle: null } }))).toBeNull()
  })
})

describe('comparePage', () => {
  const run = (html: string, seo = regionSeo()) =>
    comparePage({ seo, snapshot: parsePageHtml(html), pageUrl: PAGE_URL })

  it('passes a page publishing exactly what the endpoint answered', () => {
    const verdicts = run(pageHtml({}))
    for (const check of ['title', 'canonical', 'json-ld', 'body'] as const) {
      expect(verdicts[check]?.status, check).toBe('pass')
    }
  })

  it('names both values when the title disagrees', () => {
    const verdicts = run(pageHtml({ title: 'Ontario | Sahaja Yoga Canada' }))
    expect(verdicts.title?.status).toBe('fail')
    expect(verdicts.title?.detail).toContain('Free meditation classes in Ontario')
    expect(verdicts.title?.detail).toContain('Ontario | Sahaja Yoga Canada')
  })

  it('fails a page with no canonical at all', () => {
    expect(run(pageHtml({ canonical: null })).canonical?.status).toBe('fail')
  })

  it('accepts the page itself as the canonical where the endpoint answered none', () => {
    const verdicts = run(pageHtml({}), regionSeo({ canonical: null }))
    expect(verdicts.canonical?.status).toBe('pass')
  })

  it('fails a page naming two different canonicals, even where one is ours', () => {
    const other = 'https://sahajayoga.ca/'
    const html = pageHtml({}).replace('</head>', `<link rel="canonical" href="${other}"></head>`)
    const verdict = run(html).canonical
    expect(verdict?.status).toBe('fail')
    expect(verdict?.detail).toContain(other)
  })

  it('passes the same canonical printed twice', () => {
    const html = pageHtml({}).replace(
      '</head>',
      `<link rel="canonical" href="${PAGE_URL}/"></head>`,
    )
    expect(run(html).canonical?.status).toBe('pass')
  })

  it('fails a page with no structured data', () => {
    expect(run(pageHtml({ jsonLd: false }))['json-ld']?.status).toBe('fail')
  })

  it('fails a page whose structured data is only someone else’s', () => {
    // A theme's Organization block passed this check whether or not ours arrived.
    const verdict = run(pageHtml({ jsonLd: graphBlock([{ '@type': 'Organization', name: 'SY' }]) }))
    expect(verdict['json-ld']?.status).toBe('fail')
    expect(verdict['json-ld']?.detail).toContain('not the class details')
  })

  it('says so when a block cannot be parsed', () => {
    const verdict = run(pageHtml({ jsonLd: '{"@graph": [' }))
    expect(verdict['json-ld']?.status).toBe('fail')
    expect(verdict['json-ld']?.detail).toContain('damaged')
  })

  it('finds our node however the host wrapped it', () => {
    // Wix prints each node as a block of its own; others nest or list them.
    for (const block of [
      JSON.stringify({ '@context': 'https://schema.org', ...PLACE_NODE }),
      JSON.stringify([{ '@type': 'Organization' }, PLACE_NODE]),
      graphBlock([{ '@type': 'WebPage' }, { ...PLACE_NODE, '@type': ['AdministrativeArea'] }]),
    ]) {
      expect(run(pageHtml({ jsonLd: block }))['json-ld']?.status, block).toBe('pass')
    }
  })

  it('matches by URL, not by a name the host may have translated', () => {
    const renamed = graphBlock([{ ...PLACE_NODE, name: 'Ontário' }])
    expect(run(pageHtml({ jsonLd: renamed }))['json-ld']?.status).toBe('pass')
    const elsewhere = graphBlock([{ ...PLACE_NODE, url: 'https://sahajayoga.ca/classes/ca' }])
    expect(run(pageHtml({ jsonLd: elsewhere }))['json-ld']?.status).toBe('fail')
  })

  it('fails a page whose crawlable children never arrived', () => {
    const verdicts = run(pageHtml({ body: '<h1>Free meditation classes in Ontario</h1>' }))
    expect(verdicts.body?.status).toBe('fail')
    expect(verdicts.body?.detail).toContain('Thursday class')
  })
})

describe('parsePageHtml, against a stranger’s markup', () => {
  it('compares body text decoded, as the CMS text it looks for is', () => {
    const page = parsePageHtml('<head></head><body>Women&#x27;s Meditation &amp; Music</body>')
    expect(page.body).toContain("Women's Meditation & Music")
  })

  it('reads an unquoted canonical and structured-data type, as a minifier writes them', () => {
    const page = parsePageHtml(
      '<head><link rel=canonical href=https://a.example/x><script type=application/ld+json>{}</script></head>',
    )
    expect(page.canonicals).toEqual(['https://a.example/x'])
    expect(page.jsonLd).toEqual([{}])
  })

  it('leaves a reference past the last code point as written, rather than throwing', () => {
    expect(parsePageHtml('<head><title>A &#99999999; B</title></head>').title).toBe(
      'A &#99999999; B',
    )
  })
})

describe('siteListsUrl', () => {
  const answering = (pages: Record<string, string>) => async (url: string) =>
    ({
      ok: url in pages,
      status: url in pages ? 200 : 404,
      body: pages[url] ?? '',
    }) satisfies FetchedPage

  it('finds the page through a Sitemap: line in robots.txt', async () => {
    const verdict = await siteListsUrl({
      target: PAGE_URL,
      fetchFn: answering({
        'https://sahajayoga.ca/robots.txt': 'Sitemap: https://sahajayoga.ca/wp-sitemap.xml',
        'https://sahajayoga.ca/wp-sitemap.xml': `<urlset><url><loc>${PAGE_URL}</loc></url></urlset>`,
      }),
    })
    expect(verdict.status).toBe('pass')
  })

  it('tries /sitemap.xml even when robots.txt declares nothing', async () => {
    // A site that publishes the file and forgets the line is the common case.
    const verdict = await siteListsUrl({
      target: PAGE_URL,
      fetchFn: answering({
        'https://sahajayoga.ca/sitemap.xml': `<urlset><url><loc>${PAGE_URL}</loc></url></urlset>`,
      }),
    })
    expect(verdict.status).toBe('pass')
  })

  it('follows one level of sitemap index', async () => {
    const verdict = await siteListsUrl({
      target: PAGE_URL,
      fetchFn: answering({
        'https://sahajayoga.ca/sitemap.xml':
          '<sitemapindex><sitemap><loc>https://sahajayoga.ca/sitemap-1.xml</loc></sitemap></sitemapindex>',
        'https://sahajayoga.ca/sitemap-1.xml': `<urlset><url><loc>${PAGE_URL}</loc></url></urlset>`,
      }),
    })
    expect(verdict.status).toBe('pass')
  })

  it('fails when a reachable sitemap does not list the page', async () => {
    const verdict = await siteListsUrl({
      target: PAGE_URL,
      fetchFn: answering({
        'https://sahajayoga.ca/sitemap.xml':
          '<urlset><url><loc>https://sahajayoga.ca/about</loc></url></urlset>',
      }),
    })
    expect(verdict.status).toBe('fail')
    expect(verdict.detail).toContain(PAGE_URL)
  })

  it('refuses a Sitemap: line pointing off the host under check', async () => {
    // The SSRF bound. Whoever controls that site's robots.txt chose this URL,
    // and the verdict difference between "answered" and "did not" is a
    // reachability oracle for the network this process sits in.
    const asked: string[] = []
    const verdict = await siteListsUrl({
      target: PAGE_URL,
      fetchFn: async (url) => {
        asked.push(url)
        return {
          ok: url.endsWith('/robots.txt'),
          status: 200,
          url,
          body: 'Sitemap: http://169.254.169.254/latest/meta-data/',
        }
      },
    })
    expect(asked).not.toContain('http://169.254.169.254/latest/meta-data/')
    expect(verdict.status).toBe('skipped')
  })

  it('refuses a sitemap index child pointing off the host', async () => {
    const asked: string[] = []
    await siteListsUrl({
      target: PAGE_URL,
      fetchFn: async (url) => {
        asked.push(url)
        return {
          ok: url === 'https://sahajayoga.ca/sitemap.xml',
          status: 200,
          url,
          body:
            '<sitemapindex><sitemap><loc>http://10.0.0.5:8080/</loc></sitemap>' +
            '<sitemap><loc>file:///etc/passwd</loc></sitemap></sitemapindex>',
        }
      },
    })
    expect(asked).not.toContain('http://10.0.0.5:8080/')
    expect(asked).not.toContain('file:///etc/passwd')
  })

  it('skips rather than fails when an index lists more than it will read', async () => {
    // A plugin often appends its own sitemap last; unread is not "not listed".
    const children = Array.from(
      { length: 10 },
      (_, index) => `<sitemap><loc>https://sahajayoga.ca/s-${index}.xml</loc></sitemap>`,
    ).join('')
    const verdict = await siteListsUrl({
      target: PAGE_URL,
      fetchFn: answering({
        'https://sahajayoga.ca/sitemap.xml': `<sitemapindex>${children}</sitemapindex>`,
      }),
    })
    expect(verdict.status).toBe('skipped')
  })

  it('reads a sitemap on the www twin, which is the same site', async () => {
    const verdict = await siteListsUrl({
      target: PAGE_URL,
      fetchFn: answering({
        'https://sahajayoga.ca/robots.txt': 'Sitemap: https://www.sahajayoga.ca/sitemap-x.xml',
        'https://www.sahajayoga.ca/sitemap-x.xml': `<urlset><url><loc>${PAGE_URL}</loc></url></urlset>`,
      }),
    })
    expect(verdict.status).toBe('pass')
  })

  it('skips rather than fails when no sitemap could be reached', async () => {
    // We could not look. Not evidence the install is wrong.
    const verdict = await siteListsUrl({
      target: PAGE_URL,
      fetchFn: answering({}),
    })
    expect(verdict.status).toBe('skipped')
  })
})

describe('fetchPage bounds a third party\u2019s redirect', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  /**
   * One scripted answer per URL, recording every URL the process asked for.
   *
   * ⚠ It honours `redirect`, because that is the behaviour under test: on
   * `follow` the platform issues the request to the `Location` itself, and a
   * stub that answered the 3xx instead would make the hole invisible.
   */
  const serving = (answers: Record<string, Response>) => {
    const asked: string[] = []
    const answerFor = async (url: string, mode: RequestRedirect): Promise<Response> => {
      asked.push(url)
      const answer = answers[url]
      if (!answer) throw new Error(`unexpected fetch: ${url}`)
      const location = answer.headers.get('location')
      if (mode !== 'follow' || !location) return answer
      return answerFor(new URL(location, url).href, mode)
    }
    vi.stubGlobal('fetch', (input: string, init?: RequestInit) =>
      answerFor(String(input), init?.redirect ?? 'follow'),
    )
    return asked
  }

  const redirectTo = (location: string) =>
    new Response(null, { status: 302, headers: { location } })

  it('never issues the request a sitemap line redirects to off-host', async () => {
    const asked = serving({
      'https://sahajayoga.ca/sitemap.xml': redirectTo('http://169.254.169.254/latest/meta-data/'),
    })

    const page = await fetchPage('https://sahajayoga.ca/sitemap.xml', {
      hosts: ['sahajayoga.ca', 'www.sahajayoga.ca'],
    })

    expect(page.ok).toBe(false)
    expect(page.detail).toBe(OFF_HOST)
    // The whole point: the internal address is absent, not merely discarded.
    expect(asked).toEqual(['https://sahajayoga.ca/sitemap.xml'])
  })

  it('still follows a redirect that stays on the host under check', async () => {
    // http \u2192 https and a trailing slash are ordinary, and refusing them
    // would report a working site as publishing no sitemap.
    const asked = serving({
      'https://sahajayoga.ca/sitemap.xml': redirectTo('/sitemap_index.xml'),
      'https://sahajayoga.ca/sitemap_index.xml': new Response('<urlset></urlset>', { status: 200 }),
    })

    const page = await fetchPage('https://sahajayoga.ca/sitemap.xml', {
      hosts: ['sahajayoga.ca', 'www.sahajayoga.ca'],
    })

    expect(page.ok).toBe(true)
    expect(page.body).toContain('<urlset>')
    expect(asked).toHaveLength(2)
  })
})

describe('the stored detail is bounded', () => {
  it('truncates a detail that quotes the remote page', async () => {
    // A failing title check embeds whatever that host put in <title>, and the
    // result is stored on the row, re-read on every tab load, and emailed.
    const verdicts = comparePage({
      seo: regionSeo(),
      snapshot: parsePageHtml(pageHtml({ title: 'x'.repeat(5000) })),
      pageUrl: PAGE_URL,
    })
    expect(verdicts.title?.status).toBe('fail')
    expect(verdicts.title?.detail?.length).toBeLessThanOrEqual(300)
  })
})

describe('sampleRegion', () => {
  const MOUNT = 'https://sahajayoga.ca/classes'
  const url = (route: string): AtlasSitemapUrl => ({
    loc: `${MOUNT}${route}`,
    lastmod: '2026-10-01T00:00:00.000Z',
    route,
    locale: 'en',
  })

  it('takes the shallowest region, which is the most linked page', () => {
    expect(sampleRegion([url('/ca/ontario/toronto'), url('/ca')], MOUNT)?.route).toBe('/ca')
  })

  it('never takes a class, which has no listing to look for', () => {
    expect(sampleRegion([url('/ca/ontario/1204'), url('/ca/ontario')], MOUNT)?.route).toBe(
      '/ca/ontario',
    )
  })

  it('never takes the mount page, which is the client’s own region', () => {
    const home = { ...url('/ca'), loc: MOUNT }
    expect(sampleRegion([home, url('/ca/ontario')], MOUNT)?.route).toBe('/ca/ontario')
    expect(sampleRegion([home], MOUNT)).toBeNull()
  })

  it('never takes the world list, which is no region', () => {
    expect(sampleRegion([url('/world'), url('/ca/ontario')], MOUNT)?.route).toBe('/ca/ontario')
    expect(sampleRegion([url('/world')], MOUNT)).toBeNull()
  })

  it('is null for a client owning nothing publishable', () => {
    expect(sampleRegion([], MOUNT)).toBeNull()
  })
})

describe('runSeoChecks', () => {
  const VERIFIED = {
    domain: 'sahajayoga.ca',
    mount: '/classes',
    widgetVersion: 3,
    at: '2026-10-01T00:00:00.000Z',
  }

  const resolvers = {
    resolveSeo: async (route: string) =>
      route === '/'
        ? ({
            ...regionSeo(),
            type: 'root',
            id: null,
            route: '/',
            content: { paragraphs: ['Come and sit.'] },
          } as unknown as AtlasSeoDocument)
        : regionSeo(),
    resolveSitemap: async () => [
      { loc: PAGE_URL, lastmod: '2026-10-01T00:00:00.000Z', route: '/ca/ontario', locale: 'en' },
    ],
  }

  it('fails every page check when the mount redirects off-host', async () => {
    // Two of comparePage's failures quote what came back, so following the hop
    // would store another host's title and canonical for a manager to read.
    // A redirecting mount is also a real answer, not "we could not look".
    const results = await runSeoChecks({
      verified: VERIFIED,
      resolvers,
      fetchFn: async () => ({ ok: false, status: 302, body: '', detail: OFF_HOST }),
    })

    const pages = results.filter((result) => result.check !== 'sitemap')
    expect(pages.length).toBeGreaterThan(0)
    for (const result of pages) {
      expect(result.status).toBe('fail')
      expect(result.detail).toContain('redirects to another site')
    }
  })

  it('checks the root and one sampled region, and the sitemap once', async () => {
    const results = await runSeoChecks({
      verified: VERIFIED,
      resolvers,
      fetchFn: async (url) => ({
        ok: true,
        status: 200,
        body: url.includes('/robots.txt')
          ? `Sitemap: https://sahajayoga.ca/sitemap.xml`
          : url.includes('sitemap.xml')
            ? `<urlset><url><loc>${PAGE_URL}</loc></url></urlset>`
            : pageHtml({
                title: url === PAGE_URL ? 'Free meditation classes in Ontario' : 'Ontario',
                canonical: url === PAGE_URL ? PAGE_URL : 'https://sahajayoga.ca/classes',
                body: url === PAGE_URL ? '<li>Thursday class</li>' : '<p>Come and sit.</p>',
              }),
      }),
    })

    expect(results.map((result) => result.route)).toContain('/')
    expect(results.map((result) => result.route)).toContain('/ca/ontario')
    // The sitemap runs on the sampled region alone: a site lists its own mount
    // for reasons that have nothing to do with us.
    expect(results.filter((result) => result.check === 'sitemap')).toHaveLength(1)
    expect(results.find((result) => result.check === 'sitemap')?.route).toBe('/ca/ontario')
  })

  it('skips a page the CMS describes as another site\u2019s, rather than failing it', async () => {
    const results = await runSeoChecks({
      verified: VERIFIED,
      resolvers: {
        ...resolvers,
        resolveSeo: async () =>
          ({
            ...regionSeo({ canonical: 'https://wemeditate.com/map' }),
            type: 'root',
            id: null,
            route: '/',
          }) as unknown as AtlasSeoDocument,
        resolveSitemap: async () => [],
      },
      fetchFn: async () => ({
        ok: true,
        status: 200,
        body: pageHtml({ canonical: 'https://sahajayoga.ca/classes', title: 'Accueil' }),
      }),
    })
    const root = results.filter((result) => result.route === '/')
    expect(root.length).toBeGreaterThan(0)
    expect(root.every((result) => result.status === 'skipped')).toBe(true)
  })

  it('asks the CMS in the page’s language, not the service’s', async () => {
    const asked: string[] = []
    await runSeoChecks({
      verified: VERIFIED,
      siteLanguage: 'en',
      resolvers: {
        ...resolvers,
        resolveSeo: async (route, locale) => {
          asked.push(locale)
          return resolvers.resolveSeo(route)
        },
      },
      fetchFn: async () => ({ ok: true, status: 200, body: pageHtml({ lang: 'nl-NL' }) }),
    })
    expect(new Set(asked)).toEqual(new Set(['nl']))
  })

  describe('on a host that asks in the site’s language', () => {
    const check = (body: string, siteLanguage?: string | null) => {
      const asked: string[] = []
      const results = runSeoChecks({
        verified: VERIFIED,
        siteLanguage,
        asksInSiteLanguage: true,
        resolvers: {
          ...resolvers,
          resolveSeo: async (route, locale) => {
            asked.push(locale)
            return resolvers.resolveSeo(route)
          },
        },
        fetchFn: async () => ({ ok: true, status: 200, body }),
      })
      return { asked, results }
    }
    const language = async (body: string, siteLanguage?: string | null) =>
      (await check(body, siteLanguage).results).filter((result) => result.check === 'language')

    it('compares in the setting the host asked in, whatever the page says', async () => {
      // The Wix router asks in `Clients.language` on a main-language page, so
      // reading the page's lang would pass a title the router never served.
      const { asked, results } = check(pageHtml({ lang: 'nl' }), 'de')
      await results
      expect(new Set(asked)).toEqual(new Set(['de']))
    })

    it('fails the setting once, on the root, when the page is in another language', async () => {
      const results = await language(pageHtml({ lang: 'nl-NL' }), 'en')
      expect(results).toHaveLength(1)
      expect(results[0]).toMatchObject({ route: '/', status: 'fail' })
      expect(results[0].detail).toContain('Dutch')
      expect(results[0].detail).toContain('English')
    })

    it('says the setting is empty rather than naming a default nobody chose', async () => {
      const [result] = await language(pageHtml({ lang: 'nl' }), null)
      expect(result.status).toBe('fail')
      expect(result.detail).toContain('not set')
      expect((await language(pageHtml({ lang: 'en-GB' }), null))[0].status).toBe('pass')
    })

    it('passes a regional tag of the language set', async () => {
      expect((await language(pageHtml({ lang: 'de-AT' }), 'de'))[0].status).toBe('pass')
    })

    it('skips a page that states no language, which is not evidence either way', async () => {
      expect((await language(pageHtml({}), 'de'))[0].status).toBe('skipped')
    })
  })

  it('runs no language check where the host reads the page’s own language', async () => {
    const results = await runSeoChecks({
      verified: VERIFIED,
      siteLanguage: 'en',
      resolvers,
      fetchFn: async () => ({ ok: true, status: 200, body: pageHtml({ lang: 'nl' }) }),
    })
    expect(results.some((result) => result.check === 'language')).toBe(false)
  })

  it('skips every check on a page it could not fetch, rather than failing it', async () => {
    const results = await runSeoChecks({
      verified: VERIFIED,
      resolvers,
      fetchFn: async () => ({ ok: false, status: 503, body: '', detail: 'timed out' }),
    })
    expect(results.every((result) => result.status === 'skipped')).toBe(true)
  })
})

describe('nextSeoCheckState', () => {
  const failure = (route: string, check: SeoCheckResult['check']): SeoCheckResult => ({
    route,
    check,
    status: 'fail',
  })

  it('never touches failureCount, which would withdraw working URLs', () => {
    const folded = nextSeoCheckState({
      current: { ...EMPTY_PAGE_RECORD, failureCount: 1 },
      results: [failure('/', 'title')],
      now: new Date('2026-11-01T00:00:00Z'),
    })
    expect(folded.failureCount).toBe(1)
  })

  it('leaves the siblings it does not own exactly as they were', () => {
    const current = {
      ...EMPTY_PAGE_RECORD,
      verified: {
        domain: 'sahajayoga.ca',
        mount: '/classes',
        widgetVersion: 3,
        at: '2026-10-01T00:00:00.000Z',
      },
      routingProbe: { at: '2026-10-01T00:00:00.000Z', verdict: 'path' as const, failedAttempts: 0 },
    }
    const folded = nextSeoCheckState({
      current,
      results: [],
      now: new Date('2026-11-01T00:00:00Z'),
    })
    expect(folded.verified).toEqual(current.verified)
    expect(folded.routingProbe).toEqual(current.routingProbe)
  })

  it('keeps a failure through a run that could not look', () => {
    const broken = nextSeoCheckState({
      current: EMPTY_PAGE_RECORD,
      results: [failure('/', 'title')],
      now: new Date('2026-11-01T00:00:00Z'),
    })
    const timedOut = nextSeoCheckState({
      current: broken,
      results: [{ route: '/', check: 'title', status: 'skipped', detail: 'timed out' }],
      now: new Date('2026-11-02T00:00:00Z'),
    })
    expect(timedOut.seo?.results[0]?.status).toBe('fail')
  })

  it('tells the same check on two pages apart', () => {
    const broken = nextSeoCheckState({
      current: EMPTY_PAGE_RECORD,
      results: [failure('/', 'title')],
      now: new Date('2026-11-01T00:00:00Z'),
    })
    const timedOut = nextSeoCheckState({
      current: broken,
      results: [{ route: '/ca', check: 'title', status: 'skipped', detail: 'timed out' }],
      now: new Date('2026-11-02T00:00:00Z'),
    })
    expect(timedOut.seo?.results[0]?.status).toBe('skipped')
  })
})
