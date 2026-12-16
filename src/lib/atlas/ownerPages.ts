import type { CanonicalTarget } from './canonicalUrl'
import type { CanonicalOwner } from './regionOwners'
import type { RequestingPage } from './requestingPage'
import type { PayloadRequest } from 'payload'

import { serverEnv } from '@/lib/env'
import { baseLanguage, DEFAULT_LOCALE } from '@/lib/locales'
import type { LocaleCode } from '@/lib/locales'

import { buildCanonicalUrl, canonicalTargetForHost } from './canonicalUrl'
import { getRegionOwners, ownerForRegion } from './regionOwners'
import { getRegionTree } from './regionTree'
import { withRequestingPage } from './requestingPage'

/**
 * The pages an owner publishes on, one per language, and the URLs built on them
 * (sydevs/SahajAtlasWeb#667). Who owns a region is `./regionOwners`; this is where its URLs land.
 */

/**
 * We Meditate's own map page in `locale`: `/map` in English, `/{locale}/map` in every other
 * language SahajCloud defines, spelled as SahajCloud spells it (`/pt-BR/map`). The last rung
 * of every canonical URL, and the page a language a site has no page in links to
 * (sydevs/SahajAtlasWeb#667). It routes by `path` and has no home view.
 *
 * `SAHAJATLAS_URL` is a canonical base nowhere: the Atlas host is `noindex` on three layers.
 */
export function weMeditateTarget(locale?: string | null): CanonicalTarget {
  const base = serverEnv.WEMEDITATE_ATLAS_BASE_PATH
  return {
    origin: serverEnv.WEMEDITATE_WEB_URL,
    mount: !locale || locale === DEFAULT_LOCALE ? base : `/${locale}${base}`,
    routing: 'path',
  }
}

/** The page `owner` publishes `locale` on — its setup page when `locale` is omitted. */
function ownerPage(owner: CanonicalOwner, locale: string | null | undefined) {
  // The setup page is `owner` itself while it is verified, whether or not it counts yet.
  return (
    owner.pages.get(locale || owner.language) ??
    (!locale || locale === owner.language ? { ...owner, home: null } : undefined)
  )
}

/**
 * The route `owner`'s setup page shows bare: its script's `home`, else the region it claims.
 * `undefined` when it shows the world list.
 */
function ownerHomeRoute(
  owner: CanonicalOwner,
  pathById: ReadonlyMap<number, string>,
): string | undefined {
  return (
    ownerPage(owner, null)?.home ??
    (owner.regionId == null ? undefined : pathById.get(owner.regionId))
  )
}

/**
 * The page `owner` publishes `locale` on, as a target — the page counting in that language, its
 * setup page in its own language or for no language at all — or `null` when it has none there it
 * may publish.
 *
 * A page carries its own home view, so `buildCanonicalUrl` answers that route with the bare page
 * and every other route under it as usual. A page whose script names none shows the region the
 * service claims, as the widget does. `homeView: false` answers every page with none, which is
 * what a `home` naming no document leaves behind: the bare page is the world list.
 */
export function ownerPageTarget(
  owner: CanonicalOwner | undefined,
  locale: string | null | undefined,
  pathById: ReadonlyMap<number, string>,
  homeView = true,
): CanonicalTarget | null {
  const page = owner && ownerPage(owner, locale)
  if (!page) return null
  // A host that is not a bare host cannot make a canonical URL — see `canonicalTargetForHost` —
  // and reads as no page, rather than publishing a host nobody chose.
  const target = canonicalTargetForHost(page, page.routing)
  const region = owner.regionId == null ? undefined : pathById.get(owner.regionId)
  const home = homeView ? (page.home ?? region) : undefined
  return target && home ? { ...target, home } : target
}

/**
 * The locale this request named for itself, or `undefined` where it named none.
 *
 * `req.locale` cannot answer this. `createPayloadRequest` reads `?locale=`, then `sanitizeLocales`
 * resolves an absent, empty or unknown value to the default locale — so by the time a hook runs, a
 * read that named nothing looks exactly like one that named the default, and only the query
 * parameter's presence separates them. `all` and `*` name no single language, so they answer
 * `undefined` too. The value is `req.locale` rather than the raw parameter, so the caller gets the
 * locale the rest of the response is in.
 *
 * A nested read names none: `localeIsolatedReq` drops the parameter from its copy.
 */
export function requestedLocale(req: PayloadRequest): string | undefined {
  if (!req.searchParams?.get('locale')) return undefined
  return req.locale === 'all' ? undefined : req.locale
}

/**
 * The address a reader opens `webPath` at — a region's or an event's — under the owner of
 * `regionId`, on its page in `locale` (its setup page when `locale` is omitted, which is what
 * `webUrl` answers a read naming no locale, and what the manager emails always get), else We
 * Meditate's page in it. `null` when the owner's record cannot make a valid URL.
 *
 * ⚠ **Not always the page's `<link rel="canonical">`.** It keeps the reader's language even where
 * that language is not listed for search, whose canonical is another ({@link localizedUrlsFor}).
 *
 * **The #652 fallback client is the owner here**, not beside one, so it takes the same host
 * check a subtree owner does. Resolving per region, rather than reusing the terminal document's
 * owner, is the point: ownership is per-subtree, so `/gb` and `/gb/greater-london` legitimately
 * live on different domains. Both lookups are per-request memoized maps.
 */
export async function getCanonicalUrl(
  req: PayloadRequest,
  regionId: number | null,
  webPath: string,
  locale?: string,
  requesting?: RequestingPage,
): Promise<string | null> {
  const [owner, { pathById }] = await Promise.all([
    ownerForRegion(req, regionId).then((found) => withRequestingPage(found, requesting)),
    getRegionTree(req),
  ])
  return buildCanonicalUrl(
    ownerPageTarget(owner, locale, pathById) ?? weMeditateTarget(locale),
    webPath,
  )
}

/** One `<link rel="alternate">` row. */
interface PageAlternate {
  hreflang: string
  href: string
}

/** A route's URL in one language, and in every language a host can link to beside it. */
export interface LocalizedUrls {
  canonical: string | null
  alternates: PageAlternate[]
}

/** One page search engines are asked to index. */
export interface ListedPage {
  locale: string
  url: string
  /** The client whose own page this is, or `null` on the We Meditate surface. */
  clientId: number | null
}

/** What places one route's pages. */
interface RoutePages {
  owner: CanonicalOwner | undefined
  pathById: ReadonlyMap<number, string>
  webPath: string
  /** The atlas's enabled locales, in the operator's order. */
  locales: readonly string[]
  /**
   * The languages the route's classes are offered in, as `Events.languages` spells them. Omitted
   * for the world list, whose copy really is translated into every locale.
   */
  languages?: ReadonlySet<string>
  /** {@link ownerPageTarget}'s, for every page here. */
  homeView?: boolean
}

/**
 * Which languages a route is listed in for search: the `always` ones, and every enabled language
 * its classes are offered in. The rest open for a visitor, but their text is the original's, which
 * a search engine reads as a duplicate — so they name `standIn` as canonical: English where it is
 * offered, else the first offered language in the operator's order, else the `main` one.
 */
export function listedLocales(args: {
  main: string
  always: ReadonlySet<string>
  locales: readonly string[]
  languages: ReadonlySet<string>
}): { listed: string[]; standIn: string } {
  const { main, always, locales, languages } = args
  const offered = locales.filter((code) => languages.has(baseLanguage(code as LocaleCode)))
  return {
    listed: [
      ...[...always].filter((code) => !locales.includes(code)),
      ...locales.filter((code) => always.has(code) || offered.includes(code)),
    ],
    standIn: offered.includes(DEFAULT_LOCALE) ? DEFAULT_LOCALE : (offered[0] ?? main),
  }
}

/** `webPath` on the owner's page in `locale`, else on We Meditate's. `null` when neither can carry it. */
function pageIn(route: RoutePages, locale: string | null): ListedPage | null {
  const own = ownerPageTarget(route.owner, locale, route.pathById, route.homeView)
  const url = buildCanonicalUrl(own ?? weMeditateTarget(locale), route.webPath)
  if (!url) return null
  return {
    locale: locale ?? route.owner?.language ?? DEFAULT_LOCALE,
    url,
    clientId: own ? route.owner!.clientId : null,
  }
}

function localesOf({ owner, pathById, webPath, locales, languages, homeView }: RoutePages) {
  if (!languages) return { listed: [...locales], standIn: null }
  const main = owner?.language ?? DEFAULT_LOCALE
  // A page showing this route bare is one the site wrote in its own language, so it is listed
  // whatever its classes are offered in. The routes beneath it are not.
  const bare = [...(owner?.pages.keys() ?? [])].filter(
    (code) => ownerPageTarget(owner, code, pathById, homeView)?.home === webPath,
  )
  return listedLocales({ main, always: new Set([main, ...bare]), locales, languages })
}

/**
 * Every page `webPath` is listed at, one per language. `/api/atlas/sitemap` publishes these and
 * {@link localizedUrlsFor} answers them as `alternates`, so the two cannot disagree.
 */
export function listedPagesFor(route: RoutePages): ListedPage[] {
  return localesOf(route).listed.flatMap((code) => pageIn(route, code) ?? [])
}

/**
 * `webPath`'s canonical when read in `locale`, and its alternates (sydevs/SahajAtlasWeb#667).
 *
 * Each listed language is the owner's page in it, and otherwise We Meditate's page in it — never a
 * `?locale=` copy of the owner's own page. `x-default` is the owner's setup page, else We
 * Meditate's English one. No canonical means no alternates: a cluster of guesses is worse than none.
 */
export function localizedUrlsFor(route: RoutePages & { locale: string }): LocalizedUrls {
  const { listed, standIn } = localesOf(route)
  const locale = standIn === null || listed.includes(route.locale) ? route.locale : standIn
  const canonical = pageIn(route, locale)?.url ?? null
  const xDefault = pageIn(route, null)?.url
  if (!canonical || !xDefault) return { canonical, alternates: [] }

  return {
    canonical,
    alternates: [
      ...listedPagesFor(route).map(({ locale: hreflang, url: href }) => ({ hreflang, href })),
      { hreflang: 'x-default', href: xDefault },
    ],
  }
}

/** {@link localizedUrlsFor} for a route under `regionId`, on that region's owner. */
export async function getLocalizedUrls(
  req: PayloadRequest,
  args: {
    regionId: number | null
    webPath: string
    locale: string
    locales: readonly string[]
    languages: ReadonlySet<string>
    requesting?: RequestingPage
  },
): Promise<LocalizedUrls> {
  const [owner, { pathById }] = await Promise.all([
    ownerForRegion(req, args.regionId).then((found) => withRequestingPage(found, args.requesting)),
    getRegionTree(req),
  ])
  return localizedUrlsFor({ ...args, owner, pathById })
}

/** A region's URL in `locale`, from its id alone — a breadcrumb rung. */
export async function getLocalizedUrlForRegion(
  req: PayloadRequest,
  regionId: number,
  locale: string,
  requesting?: RequestingPage,
): Promise<string | null> {
  const webPath = (await getRegionTree(req)).pathById.get(regionId)
  return webPath === undefined ? null : getCanonicalUrl(req, regionId, webPath, locale, requesting)
}

/**
 * The route `clientId`'s primary page shows bare — its home view — while it owns the region it
 * claims, else `null`. Read off the resolved ownership map, so a client that cannot publish a
 * canonical, and the loser of a duplicate claim (the lower id wins), both read as none.
 *
 * `clientId` is optional because an unauthenticated caller has none, which is the answer either way.
 */
export async function getClientHomeRoute(
  req: PayloadRequest,
  clientId: number | undefined,
  requesting?: RequestingPage,
): Promise<string | null> {
  const [owners, { pathById }] = await Promise.all([getRegionOwners(req), getRegionTree(req)])
  for (const [regionId, owner] of owners) {
    if (owner.clientId === clientId && owner.regionId === regionId) {
      return ownerHomeRoute(withRequestingPage(owner, requesting), pathById) ?? null
    }
  }
  return null
}
