import type { AtlasSeoDocument } from '@/endpoints/atlas/seo/seoDocument'
import type { AtlasSitemapUrl } from '@/endpoints/responseTypes'
import { canonicalMountUrl } from '@/lib/atlas/canonicalUrl'
import { isValidCanonicalDomain } from '@/lib/clients/canonical'
import { siteHosts } from '@/lib/clients/site'
import type { SeoCheckId, SeoCheckResult, VerifiedEmbed } from '@/lib/clients/verification'
import ISO6391 from 'iso-639-1'

import {
  baseLanguage,
  DEFAULT_LOCALE,
  isValidLocale,
  type LocaleCode,
  localeForLanguage,
} from '@/lib/locales'

import { decodeEntities } from './readinessMarker'

/**
 * Whether a verified embed is actually publishing the metadata we gave it
 * (#1055): what a **crawler** sees — raw HTML, no JavaScript — carries the
 * `<title>`, canonical, JSON-LD and crawlable body the SEO endpoint answered.
 * `verifyEmbed` asks the opposite question, and a page can pass one and fail
 * the other; this failure looks perfect to the volunteer and is unindexable.
 *
 * **Plain HTTP, deliberately.** A headless render shows the page *after* the
 * widget replaced its children, the state no crawler is in.
 *
 * ⚠ **Every result is a warning, never a failure.** Nothing here reaches
 * `failureCount`; `nextSeoCheckState` says why.
 *
 * ⚠ **The resolvers are injected rather than imported**, which is also what
 * lets `tests/unit/seo-checks.spec.ts` drive every check with no database.
 */

const FETCH_TIMEOUT_MS = 8000

/**
 * The whole pass's budget, shared by every fetch in it.
 *
 * ⚠ **"Verify now" must answer inside Cloudflare's 100 s origin limit** (#644),
 * after a browser verification of up to 45 s — and the pass runs beside the
 * routing probe, so this, not the sum of its fetches, is what it adds.
 */
const SEO_PASS_DEADLINE_MS = 40_000

/** Sitemap documents one check will read, index entries included — and so queued. */
const MAX_SITEMAP_DOCUMENTS = 6

/** In the tab's order. One list, so every branch covers the same set. */
const PAGE_CHECKS = ['title', 'canonical', 'json-ld', 'body'] as const
type PageCheck = (typeof PAGE_CHECKS)[number]

export interface FetchedPage {
  ok: boolean
  status: number
  body: string
  detail?: string
}

interface FetchPageOptions {
  /**
   * The site's hosts — its domain and www twin (`siteHosts`). A redirect that
   * leaves them is refused rather than followed.
   *
   * ⚠ **Judged before each hop, never on the answer.** A followed redirect has
   * already issued the request — a `Sitemap:` line that 302s to an internal
   * address is the hole {@link onHost} closes, one hop further out.
   */
  hosts: readonly string[]
  /** The pass's shared deadline ({@link SEO_PASS_DEADLINE_MS}). */
  signal?: AbortSignal
}

export type FetchPage = (url: string, options: FetchPageOptions) => Promise<FetchedPage>

const MAX_SAME_HOST_REDIRECTS = 4

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])

/**
 * Most bytes of one document we will read.
 *
 * ⚠ **A cap, because the other end is not ours.** Every value compared is near
 * the top of the page, and unbounded a hostile host can stream whatever it
 * manages inside the timeout into this process's heap.
 */
const MAX_BODY_BYTES = 1_024 * 1_024

/**
 * Fetch one document as a crawler would, and **never throw**: the caller has to
 * tell "their page is wrong" from "we could not look", as with `browserRendering`.
 */
export const fetchPage: FetchPage = async (url, { hosts, signal }) => {
  try {
    // One budget for the whole chain, not one per hop.
    const timeout = AbortSignal.timeout(FETCH_TIMEOUT_MS)
    const bound = signal ? AbortSignal.any([timeout, signal]) : timeout
    // `manual` is the only mode that can refuse a hop before it is taken.
    let current = url
    for (let hop = 0; ; hop++) {
      const response = await fetch(current, {
        redirect: 'manual',
        headers: {
          // Named, so a site can tell what hit it and allowlist us.
          'User-Agent': 'SahajCloud-SEO-Check (+https://github.com/sydevs/SahajCloud)',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
        signal: bound,
      })

      const location = REDIRECT_STATUSES.has(response.status)
        ? response.headers.get('location')
        : null
      if (!location) {
        return {
          ok: response.ok,
          status: response.status,
          body: response.ok ? await readCapped(response) : '',
        }
      }

      const next = onHost(URL.parse(location, current)?.href ?? '', hosts)
      if (!next) {
        return { ok: false, status: response.status, body: '', detail: OFF_HOST }
      }
      if (hop >= MAX_SAME_HOST_REDIRECTS) {
        return { ok: false, status: response.status, body: '', detail: TOO_MANY_HOPS }
      }
      current = next
    }
  } catch (error) {
    return {
      ok: false,
      status: 0,
      body: '',
      detail: error instanceof Error ? error.message : String(error),
    }
  }
}

/** Why a bounded fetch gave up. */
export const OFF_HOST = 'The redirect left the host under check, so it was not followed.'
const TOO_MANY_HOPS = 'Too many redirects on this host.'

/** The first {@link MAX_BODY_BYTES} of a response, decoded as UTF-8. */
async function readCapped(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (!reader) return ''

  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      chunks.push(value)
      size += value.byteLength
      // Truncate rather than refuse: the `<head>` is at the front.
      if (size >= MAX_BODY_BYTES) break
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }

  return new TextDecoder('utf-8').decode(Buffer.concat(chunks))
}

interface PageSnapshot {
  title: string | null
  /** Every `<link rel=canonical>` in the head, in order, entities decoded. */
  canonicals: string[]
  /** Every `ld+json` block on the page, parsed; `undefined` for one that does not parse. */
  jsonLd: unknown[]
  /** Everything after `</head>`, entities decoded, as the CMS text it is compared with is. */
  body: string
}

/**
 * Read one page's `<head>` facts and its body text out of raw HTML.
 *
 * ⚠ **Regex, not a parser, and that is a bounded decision rather than a
 * shortcut.** Every value compared is one *we* generated, so the only question
 * is whether that exact string came back — not worth a parser dependency for a
 * warning channel.
 *
 * ⚠ **Every reader finds a tag first and reads its attributes from that slice
 * alone.** This is a stranger's page of up to a megabyte, read on our event
 * loop, and one regex spanning tag and attribute backtracked for seconds on a
 * crafted page — synchronously, so no deadline could stop it.
 */
export function parsePageHtml(html: string): PageSnapshot {
  const headEnd = html.search(/<\/head\s*>/i)
  const head = headEnd === -1 ? html : html.slice(0, headEnd)
  const body = headEnd === -1 ? html : html.slice(headEnd)

  const title = elements(head, 'title').next().value?.text ?? null

  const canonicals: string[] = []
  for (const { tag } of tags(head, 'link')) {
    const rel = attribute(tag, 'rel')?.toLowerCase().split(/\s+/)
    const href = attribute(tag, 'href')
    if (rel?.includes('canonical') && href) canonicals.push(decodeEntities(href).trim())
  }

  // Anywhere: a host is free to put it in either half.
  const jsonLd: unknown[] = []
  for (const { tag, text } of elements(html, 'script')) {
    if (attribute(tag, 'type')?.trim().toLowerCase() !== 'application/ld+json') continue
    jsonLd.push(parseJson(text))
  }

  return {
    title: title === null ? null : decodeEntities(title).trim(),
    canonicals,
    jsonLd,
    body: decodeEntities(body),
  }
}

/** Each `<name …>` tag, as a slice of its own, with the index just past it. */
function* tags(html: string, name: string): Generator<{ tag: string; end: number }> {
  const starts = new RegExp(`<${name}\\b`, 'gi')
  for (let match = starts.exec(html); match; match = starts.exec(html)) {
    const close = html.indexOf('>', match.index)
    const end = close === -1 ? html.length : close + 1
    yield { tag: html.slice(match.index, end), end }
    starts.lastIndex = end
  }
}

/** Each `<name>…</name>` element's opening tag and raw text, stopping at the first unclosed one. */
function* elements(html: string, name: string): Generator<{ tag: string; text: string }> {
  const starts = new RegExp(`<${name}\\b`, 'gi')
  const closes = new RegExp(`</${name}\\s*>`, 'gi')
  for (let match = starts.exec(html); match; match = starts.exec(html)) {
    const open = html.indexOf('>', match.index)
    if (open === -1) return
    closes.lastIndex = open + 1
    const close = closes.exec(html)
    // Nothing later closes either, so searching again from each would be quadratic.
    if (!close) return
    yield { tag: html.slice(match.index, open + 1), text: html.slice(open + 1, close.index) }
    // Past the close: a script's text may spell `<script` without opening one.
    starts.lastIndex = closes.lastIndex
  }
}

/** One attribute's value from one tag. `\s` before the name, so `data-lang` is not `lang`. */
function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)
  return match ? (match[1] ?? match[2] ?? match[3]) : null
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * The locale a host page asked the CMS for, so it is compared with what it was
 * served rather than with `Clients.language`, which can disagree with it. A
 * host that asks in the setting itself is not read here (`asksInSiteLanguage`).
 *
 * ⚠ **The loader's `locale=` first, then `<html lang>`, then `siteLanguage`.**
 * The WordPress plugin writes the loader's from the value its SEO head is
 * fetched in, because a theme may hard-code `<html lang>`
 * (sydevs/SahajAtlasWordpress `includes/embed.php`). It retries a refused tag
 * as its bare language and then with none, so that tag resolves its way:
 * `pt-PT` was served English, not `pt-BR`. A page with no loader locale — a
 * custom site — resolves the way the Wix route resolves its language.
 */
export function pageLocale(html: string, siteLanguage?: string | null): LocaleCode {
  const asked = loaderLocale(html)
  if (!asked) return localeForLanguage(htmlLang(html) ?? siteLanguage)

  const bare = asked.split('-')[0]
  return isValidLocale(asked) ? asked : isValidLocale(bare) ? bare : DEFAULT_LOCALE
}

/** The bare language a page declares — `nl` for `nl-NL` — or `null` where it states none. */
export function pageLanguage(html: string): string | null {
  return (loaderLocale(html) ?? htmlLang(html))?.split('-')[0].toLowerCase() || null
}

function htmlLang(html: string): string | null {
  const first = tags(html, 'html').next().value
  return first ? attribute(first.tag, 'lang')?.trim() || null : null
}

function loaderLocale(html: string): string | null {
  for (const { tag } of elements(html, 'script')) {
    const src = attribute(tag, 'src')
    if (!src || !/\/auto\.js\b/i.test(src)) continue
    // WordPress escapes the `&` in an enqueued URL as `&#038;`.
    const url = URL.parse(decodeEntities(src), 'https://loader.invalid/')
    return url?.searchParams.get('locale') || null
  }
  return null
}

/** Compare two URLs the way a `<link rel=canonical>` should be compared. */
export function sameUrl(a: string | null, b: string | null): boolean {
  if (!a || !b) return false
  const normalize = (value: string): string | null => {
    const url = URL.parse(value)
    if (!url) return null
    // A trailing slash on the path is not a different page, and a host's case is
    // not either. Everything else — the query included — is.
    const path = url.pathname.replace(/\/+$/, '')
    return `${url.protocol}//${url.host.toLowerCase()}${path}${url.search}`
  }
  const left = normalize(a)
  return left !== null && left === normalize(b)
}

/**
 * The distinctive body text to look for on one page, or `null` (`skipped`).
 *
 * ⚠ **Never the page title.** A theme renders the title in the body too, so it
 * passes on a page whose crawlable children never arrived — the failure this
 * check exists to catch.
 */
export function bodyProbe(seo: AtlasSeoDocument): string | null {
  if (seo.type === 'region') {
    const event = seo.content.events.find((card) => card.title)
    return event?.title ?? seo.content.subtitle ?? null
  }
  if (seo.type === 'event') {
    return seo.content.schedule.oneLine || seo.content.address?.oneLine || null
  }
  return seo.content.paragraphs.find((paragraph) => paragraph.trim().length > 0) ?? null
}

type Verdict = { status: SeoCheckResult['status']; detail?: string }

/**
 * Longest `detail` stored.
 *
 * ⚠ **A `detail` quotes the remote page**, so its length is the other end's
 * choice. Bounded here, where every verdict is built, rather than at the row
 * and the tab.
 */
const MAX_DETAIL_LENGTH = 300

const clamp = (detail: string): string =>
  detail.length <= MAX_DETAIL_LENGTH ? detail : `${detail.slice(0, MAX_DETAIL_LENGTH - 1)}…`

const pass = (): Verdict => ({ status: 'pass' })
const fail = (detail: string): Verdict => ({ status: 'fail', detail: clamp(detail) })
const skip = (detail: string): Verdict => ({ status: 'skipped', detail: clamp(detail) })

/** Closed, not `Partial`, so a mis-keyed check is a compile error. */
type PageVerdicts = Record<PageCheck, Verdict>

/**
 * The four page checks. Each failure names what was expected and what arrived,
 * which is what a volunteer can act on.
 */
export function comparePage(args: {
  seo: AtlasSeoDocument
  snapshot: PageSnapshot
  /** The expected canonical whenever the endpoint answered none. */
  pageUrl: string
}): PageVerdicts {
  const { seo, snapshot, pageUrl } = args

  const probe = bodyProbe(seo)

  return {
    title:
      snapshot.title === null
        ? fail('The page has no title.')
        : snapshot.title === seo.title
          ? pass()
          : fail(`The page title should be “${seo.title}”, but it is “${snapshot.title}”.`),
    canonical: canonicalVerdict(snapshot.canonicals, seo.canonical ?? pageUrl),
    'json-ld': jsonLdVerdict(snapshot.jsonLd, seo),
    body:
      probe === null
        ? skip('This page has no distinctive text to look for.')
        : snapshot.body.includes(probe)
          ? pass()
          : fail(`The page text does not include “${probe}”.`),
  }
}

function canonicalVerdict(canonicals: string[], expected: string): Verdict {
  const [first, ...rest] = canonicals
  if (first === undefined) return fail('The page does not say which address is its main one.')

  // ⚠ Two that disagree are a failure even where one is ours: a search engine
  // that finds conflicting canonicals trusts neither. Usually another SEO
  // plugin printing its own.
  const other = rest.find((canonical) => !sameUrl(canonical, first))
  if (other !== undefined) {
    return fail(
      `The page names two main addresses, ${first} and ${other}, so search engines may ignore both.`,
    )
  }
  return sameUrl(first, expected)
    ? pass()
    : fail(`The page should name ${expected} as its main address, but names ${first}.`)
}

/**
 * Whether one of the page's `ld+json` blocks carries the node the endpoint
 * answered first — the class, place or site the page is about.
 *
 * ⚠ **Ours, not any.** A theme or another plugin prints structured data of its
 * own, so a block's presence passed a page our block never reached.
 */
function jsonLdVerdict(blocks: unknown[], seo: AtlasSeoDocument): Verdict {
  const ours = seo.jsonLdGraph['@graph'][0]
  if (!ours) return blocks.length > 0 ? pass() : skip('There are no class details to look for.')
  if (blocks.some((block) => jsonLdNodes(block).some((node) => sameNode(node, ours)))) return pass()

  if (blocks.length === 0) {
    return fail('The page is missing the class details search engines read (structured data).')
  }
  return blocks.includes(undefined)
    ? fail(
        'The class details for search engines (structured data) are damaged, so they cannot be read.',
      )
    : fail('The page has structured data, but not the class details Sahaj Atlas provides.')
}

/** Every node of a parsed block: the block itself, its array items, and its `@graph`. */
function jsonLdNodes(block: unknown): Record<string, unknown>[] {
  if (Array.isArray(block)) return block.flatMap(jsonLdNodes)
  if (!block || typeof block !== 'object') return []
  const node = block as Record<string, unknown>
  return [node, ...(Array.isArray(node['@graph']) ? node['@graph'].flatMap(jsonLdNodes) : [])]
}

function sameNode(node: Record<string, unknown>, ours: Record<string, unknown>): boolean {
  const types = [node['@type']].flat()
  if (!types.includes(ours['@type'])) return false
  // The URL where we gave one, since a host may translate or trim a name.
  return typeof ours.url === 'string'
    ? typeof node.url === 'string' && sameUrl(node.url, ours.url)
    : node.name === ours.name
}

/**
 * Does a sitemap this site publishes list `target`?
 *
 * **Platform-agnostic on purpose**: it looks where every crawler looks — the
 * `Sitemap:` lines in `robots.txt`, plus `/sitemap.xml`. One level of
 * `<sitemapindex>` is read, so a malformed index is not a crawl.
 */
export async function siteListsUrl(args: {
  target: string
  fetchFn?: FetchPage
  signal?: AbortSignal
}): Promise<Verdict> {
  const { target, signal } = args
  const get = args.fetchFn ?? fetchPage

  const url = URL.parse(target)
  if (!url) return skip('This page has no resolvable origin.')
  const { origin } = url
  const hosts = siteHosts(url.hostname)

  const robots = await get(`${origin}/robots.txt`, { hosts, signal })
  const declared = robots.ok
    ? [...robots.body.matchAll(/^\s*sitemap\s*:\s*(\S+)\s*$/gim)].map((match) => match[1])
    : []
  // Whatever robots.txt said: publishing the file and forgetting the line is common.
  const queue = [...declared, `${origin}/sitemap.xml`].flatMap(
    (candidate) => onHost(candidate, hosts) ?? [],
  )

  const seen = new Set<string>()
  let read = 0
  let reachable = false
  // Whether an index listed more than the check will read.
  let cut = false

  while (queue.length > 0 && read < MAX_SITEMAP_DOCUMENTS) {
    const next = queue.shift() as string
    if (seen.has(next)) continue
    seen.add(next)

    // ⚠ `hosts`, not a check on the answer: an on-host candidate can still redirect off it.
    const document = await get(next, { hosts, signal })
    read++
    if (!document.ok) continue
    reachable = true

    const locations = [...document.body.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((match) =>
      decodeEntities(match[1]),
    )
    if (locations.some((location) => sameUrl(location, target))) return pass()

    if (/<sitemapindex\b/i.test(document.body)) {
      const children = locations.flatMap((location) => onHost(location, hosts) ?? [])
      cut ||= children.length > MAX_SITEMAP_DOCUMENTS
      queue.push(...children.slice(0, MAX_SITEMAP_DOCUMENTS))
    }
  }

  // ⚠ **Unread sitemaps are no evidence the page is missing**: a plugin often
  // appends its own sitemap last in a long index.
  if (cut || queue.some((candidate) => !seen.has(candidate))) {
    return skip('Your site’s sitemaps are too many to read through, so this was not checked.')
  }
  return reachable
    ? fail(`Your site’s sitemap does not list ${target} yet.`)
    : skip('This site publishes no sitemap we could reach.')
}

/**
 * `raw` as an absolute https URL on one of `hosts`, or `null`.
 *
 * ⚠ **Half the SSRF bound, and the reason it is a bound rather than a filter.**
 * The `Sitemap:` lines and `<loc>` children are URLs a third party chose, and
 * unrestricted they make this a reachability oracle for the Railway network:
 * the stored verdict differs between "a document answered" and
 * "nothing did". A sitemap on another domain is deliberately not followed.
 *
 * ⚠ **The other half is {@link FetchPageOptions.hosts}**, which applies this
 * to every redirect hop.
 */
function onHost(raw: string, hosts: readonly string[]): string | null {
  const url = URL.parse(raw)
  // https only: a plain-http hop is what a DNS-rebinding host would answer on,
  // and every page checked is https (`primaryPageUrl`).
  if (!url || url.protocol !== 'https:') return null
  return hosts.includes(url.host.toLowerCase()) ? url.href : null
}

/** Injected, with the client baked in — see the module docblock. */
interface SeoAuditResolvers {
  resolveSeo: (route: string, locale: LocaleCode) => Promise<AtlasSeoDocument | null>
  resolveSitemap: () => Promise<AtlasSitemapUrl[]>
}

/**
 * The one region page checked, from the client's own sitemap: these run nightly
 * against somebody else's server. A region has a listing to look for, and the
 * shallowest is the most linked and least likely to have been re-slugged.
 */
export function sampleRegion(urls: readonly AtlasSitemapUrl[]): AtlasSitemapUrl | null {
  const regions = urls.filter((url) => {
    const segments = url.route.split('/').filter(Boolean)
    return segments.length > 0 && !/^\d+$/.test(segments[segments.length - 1])
  })
  if (regions.length === 0) return null
  return regions.reduce((shallowest, candidate) =>
    candidate.route.split('/').length < shallowest.route.split('/').length ? candidate : shallowest,
  )
}

/**
 * Run every check on the atlas root and one sampled region.
 *
 * The sitemap check runs on the region alone: a site lists its own mount for
 * reasons that have nothing to do with us, so finding the root proves nothing.
 */
export async function runSeoChecks(args: {
  verified: VerifiedEmbed
  resolvers: SeoAuditResolvers
  /** `Clients.language`, for a page that declares no language of its own. */
  siteLanguage?: string | null
  /** The host asks the CMS in `siteLanguage` whatever its page says (`asksInSiteLanguage`). */
  asksInSiteLanguage?: boolean
  fetchFn?: FetchPage
}): Promise<SeoCheckResult[]> {
  const { verified, resolvers } = args
  const language = { site: args.siteLanguage, asked: args.asksInSiteLanguage ?? false }
  const get = args.fetchFn ?? fetchPage
  const signal = AbortSignal.timeout(SEO_PASS_DEADLINE_MS)

  // ⚠ `canonicalMountUrl`, not `buildCanonicalUrl(target, '/')`, which refuses
  // `/` as a webPath. The domain is re-checked: the job writes it with raw SQL.
  const mountUrl = isValidCanonicalDomain(verified.domain)
    ? canonicalMountUrl({ origin: `https://${verified.domain}`, mount: verified.mount })
    : null
  if (!mountUrl) {
    return [
      {
        route: '/',
        check: 'title',
        status: 'skipped',
        detail: 'This service has no publishable canonical URL yet.',
      },
    ]
  }

  const pages: { route: string; url: string }[] = [{ route: '/', url: mountUrl }]

  const sitemap = await resolvers.resolveSitemap()
  const sample = sampleRegion(sitemap)
  if (sample) pages.push({ route: sample.route, url: sample.loc })

  // Overlapped, and bounded by one deadline — see `SEO_PASS_DEADLINE_MS`.
  const sitemapCheck: Promise<SeoCheckResult> = sample
    ? siteListsUrl({ target: sample.loc, fetchFn: get, signal }).then((verdict) => ({
        route: sample.route,
        check: 'sitemap' as const,
        ...verdict,
      }))
    : Promise.resolve({
        route: '/',
        check: 'sitemap',
        status: 'skipped',
        detail: 'This service owns no region page to look for yet.',
      })

  const [sitemapResult, ...pageResults] = await Promise.all([
    sitemapCheck,
    ...pages.map((page) => checkPage(page, resolvers, get, signal, language)),
  ])
  return [...pageResults.flat(), sitemapResult]
}

async function checkPage(
  page: { route: string; url: string },
  resolvers: SeoAuditResolvers,
  get: FetchPage,
  signal: AbortSignal,
  language: { site: string | null | undefined; asked: boolean },
): Promise<SeoCheckResult[]> {
  // ⚠ **Bounded to the mount's own host, like every sitemap fetch, and for a
  // sharper reason.** Two failures quote what came back, so a mount that 302s to
  // an internal address would read that address's title and canonical into the
  // stored detail a manager is shown.
  const fetched = await get(page.url, { hosts: siteHosts(URL.parse(page.url)?.hostname), signal })
  // Fetched first, because the page says which language to ask the CMS in.
  const seo = await resolvers.resolveSeo(
    page.route,
    fetched.ok && !language.asked
      ? pageLocale(fetched.body, language.site)
      : localeForLanguage(language.site),
  )

  // Once per site, on the page every install has.
  const languageResult: SeoCheckResult[] =
    language.asked && page.route === '/'
      ? [{ route: page.route, check: 'language', ...languageVerdict(fetched, language.site) }]
      : []
  const every = (verdict: (check: PageCheck) => Verdict): SeoCheckResult[] => [
    ...PAGE_CHECKS.map((check) => ({ route: page.route, check, ...verdict(check) })),
    ...languageResult,
  ]

  if (!seo) {
    return [
      {
        route: page.route,
        check: 'title',
        status: 'skipped',
        detail: 'The CMS no longer resolves this route.',
      },
      ...languageResult,
    ]
  }

  if (fetched.detail === OFF_HOST) {
    // A real answer about the install, not "we could not look".
    return every(() =>
      fail(`${page.url} redirects to another site, so search engines never see this page.`),
    )
  }

  if (!fetched.ok) {
    // Could not look: skipped on every check, so the tab shows why.
    return every(() => skip(fetched.detail ?? `The page answered ${fetched.status}.`))
  }

  // ⚠ **A page the CMS describes as another site's is not this install's to
  // publish.** A service that owns no region gets the atlas surface's canonical
  // on its root, and a host declines an answer like that by design (WordPress
  // keeps its own head). So is the first Check of a new install, whose `verified`
  // is not written yet. Comparing would report a correct install as broken.
  const canonicalHost = seo.canonical ? URL.parse(seo.canonical)?.hostname : null
  if (canonicalHost && !siteHosts(URL.parse(page.url)?.hostname).includes(canonicalHost)) {
    return every(() => skip('This site is not the home for its region’s links yet.'))
  }

  const verdicts = comparePage({ seo, snapshot: parsePageHtml(fetched.body), pageUrl: page.url })
  return every((check) => verdicts[check])
}

/**
 * Whether the site's own pages are in the language its host asks the CMS in.
 *
 * ⚠ **Compared by language, not locale**: the setting offers bare languages
 * only, so a page in `en-AU` is in the English it names.
 */
function languageVerdict(fetched: FetchedPage, siteLanguage: string | null | undefined): Verdict {
  if (!fetched.ok) return skip(fetched.detail ?? `The page answered ${fetched.status}.`)

  const page = pageLanguage(fetched.body)
  if (page === null) return skip('The page does not say which language it is in.')

  const setting = siteLanguage?.toLowerCase() || baseLanguage(DEFAULT_LOCALE)
  if (page === setting) return pass()

  const name = (code: string) => ISO6391.getName(code) || code
  return fail(
    siteLanguage
      ? `Your site is in ${name(page)}, but “Language of your site” says ${name(setting)}, so search engines get ${name(setting)} class pages.`
      : `Your site is in ${name(page)}, but “Language of your site” is not set, so search engines get English class pages.`,
  )
}
