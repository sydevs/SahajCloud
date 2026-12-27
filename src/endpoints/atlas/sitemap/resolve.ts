import type { AtlasSitemapUrl } from '../../responseTypes'
import type { PayloadRequest, SelectType } from 'payload'

import { WORLD_ROUTE } from '@/lib/atlas/canonicalUrl'
import { getClientHomeRoute, listedPagesFor, ownerPageTarget } from '@/lib/atlas/ownerPages'
import type { CanonicalOwner } from '@/lib/atlas/regionOwners'
import { getCanonicalFallbackOwner, getRegionOwners } from '@/lib/atlas/regionOwners'
import { getRegionTree } from '@/lib/atlas/regionTree'
import type { RequestingPage } from '@/lib/atlas/requestingPage'
import { withRequestingPage } from '@/lib/atlas/requestingPage'
import { isValidLocale } from '@/lib/locales'
import { relationId } from '@/lib/utilities/relationId'
import type { Region } from '@/payload-types'
import { asTrustedReq } from '@/plugins/usage/hooks'

import { currentClassesIn, languagesOf } from '../currentClasses'
import { classesByRegion, ownedRegionIds, sortSitemapUrls } from './sitemapUrls'
import { getAtlasLocales } from '../seo/atlasLocales'

/**
 * Which atlas pages one client's sitemap lists — the one resolution `GET /api/atlas/sitemap`
 * and `GET /api/atlas/wix/sitemap` (#1055) both serialize.
 *
 * **A page is listed by the site its canonical is on, in every language it is listed in**
 * (`listedPagesFor`, which `/api/atlas/seo` answers its `alternates` from, so the two agree: #650).
 */

/**
 * The fields one sitemap row is built from — no URL field, since every `loc` is composed below.
 * `webPath` carries the publish gate, so a draft class still drops out. `name` and `title` are
 * Wix's (#1055): one more column, never a second query.
 */
const REGION_SELECT: SelectType = {
  webPath: true,
  contentChangedAt: true,
  createdAt: true,
  name: true,
}
const EVENT_SELECT: SelectType = {
  webPath: true,
  contentChangedAt: true,
  createdAt: true,
  region: true,
  title: true,
  languages: true,
}

/**
 * The latest change among `docs`. Every published page carries `contentChangedAt`; `createdAt`
 * stands in only for a row written beneath the hooks, which never claims a change that did not
 * happen.
 */
function newestOf(
  docs: readonly { contentChangedAt?: string | null; createdAt: string }[],
): string {
  return docs.reduce((newest, doc) => {
    const date = doc.contentChangedAt ?? doc.createdAt
    return date > newest ? date : newest
  }, '')
}

export interface AtlasSitemapResolution {
  /** Ascending by route, then by locale. */
  urls: AtlasSitemapUrl[]
  /**
   * Each route's display name. Not a key on `AtlasSitemapUrl`, which client
   * repos sync by raw GitHub URL — a key added there changes three repos' contract.
   */
  titleByRoute: Map<string, string>
  /**
   * The route of the client's own region, whose page is its mount (#1384), or
   * `null`. Not a key on `AtlasSitemapUrl`, for the same reason as `titleByRoute`.
   */
  mountRoute: string | null
  /** The language of the client's main page, for a reader of that page's rows alone; `null` when it owns nothing. */
  mainLocale: string | null
}

/**
 * Every atlas page `clientId` is asked to list, one row per language.
 *
 * Ownership is per-subtree with the **nearest** declaring ancestor winning. The canonical
 * *fallback* client (#652) is We Meditate, so it lists the regions nobody claims, and, for a
 * region somebody does, each language its owner has no page in — plus the world list, which no
 * document stands for.
 *
 * A place with no class beneath it is left out: its page is a name and an empty list.
 */
export async function resolveAtlasSitemap(args: {
  req: PayloadRequest
  clientId: number
  /** What the host said about the page asking, which moves its home view. */
  requesting?: RequestingPage
}): Promise<AtlasSitemapResolution> {
  const { req, clientId, requesting } = args

  // Memoized reads; the fallback lookup is the one `sy-atlas-config` read #652 adds.
  const [ownerById, fallback, { chainById, pathById }] = await Promise.all([
    getRegionOwners(req),
    getCanonicalFallbackOwner(req),
    getRegionTree(req),
  ])
  const isFallback = fallback?.clientId === clientId
  const regionIds = isFallback
    ? [...chainById.keys()].sort((a, b) => a - b)
    : ownedRegionIds(ownerById, clientId)
  // Nothing owned means nothing to enumerate — and no reads at all.
  if (regionIds.length === 0) {
    return { urls: [], titleByRoute: new Map(), mountRoute: null, mainLocale: null }
  }

  const listed = new Set(regionIds)
  // A place is listed in its classes' languages, wherever beneath it they are — a subtree a
  // nearer client owns included, since the place's own page shows those classes too.
  const beneath = [...chainById]
    .filter(([, chain]) => chain.some((id) => listed.has(id)))
    .map(([id]) => id)
  const main = isFallback ? fallback : ownerById.get(regionIds[0])
  const mainLocale = main?.language ?? null
  const [locales, regions, classes] = await Promise.all([
    getAtlasLocales(req),
    req.payload.find({
      collection: 'regions',
      where: { id: { in: regionIds } },
      // Wix lists the main language's rows alone, titled by these names.
      ...(mainLocale && isValidLocale(mainLocale) ? { locale: mainLocale } : {}),
      pagination: false,
      depth: 0,
      select: REGION_SELECT,
      overrideAccess: false,
      req: asTrustedReq(req),
    }),
    currentClassesIn(req, beneath, EVENT_SELECT),
  ])

  const ownerOf = (regionId: number): CanonicalOwner | undefined =>
    withRequestingPage(ownerById.get(regionId) ?? fallback, requesting)
  const titleByRoute = new Map<string, string>()
  const urls: AtlasSitemapUrl[] = []
  const list = (row: {
    webPath: string
    /** Where the document lives, when not at `webPath`. */
    route?: string
    lastmod: string
    owner: CanonicalOwner | undefined
    languages?: ReadonlySet<string>
  }) => {
    const { webPath, route = webPath, lastmod, owner, languages } = row
    for (const page of listedPagesFor({ owner, pathById, webPath, locales, languages })) {
      // A page on no client's site is We Meditate's, which is the fallback client's to list.
      if ((page.clientId ?? fallback?.clientId) !== clientId) continue
      urls.push({ loc: page.url, lastmod, route, locale: page.locale })
    }
  }

  const beneathRegion = classesByRegion(classes, chainById)
  for (const doc of regions.docs as Region[]) {
    const held = beneathRegion.get(doc.id)
    if (!held || !doc.webPath) continue
    if (doc.name) titleByRoute.set(doc.webPath, doc.name)
    list({
      webPath: doc.webPath,
      // Its page lists the classes beneath it, so it changes when one does. A class leaving the
      // list stamps it, so the date never falls on a write (`stampRegions.ts`).
      lastmod: newestOf([doc, ...held]),
      owner: ownerOf(doc.id),
      languages: languagesOf(held),
    })
  }
  for (const doc of classes) {
    const regionId = relationId(doc.region)
    if (regionId === null || !listed.has(regionId) || !doc.webPath) continue
    if (doc.title) titleByRoute.set(doc.webPath, doc.title)
    list({
      webPath: doc.webPath,
      lastmod: newestOf([doc]),
      owner: ownerOf(regionId),
      languages: languagesOf([doc]),
    })
  }

  // Off the memoized ownership map and tree, so this costs no read.
  const mountRoute = await getClientHomeRoute(req, clientId, requesting)

  if (isFallback && classes.length > 0) {
    // The world list names no document, and its copy is translated into every locale. It shows
    // every class, so it is listed even where other sites publish all of them.
    const owner = withRequestingPage(fallback, requesting)
    const route = ownerPageTarget(owner, null, pathById)?.home ? WORLD_ROUTE : '/'
    list({
      route,
      webPath: '/',
      lastmod: newestOf([...(regions.docs as Region[]), ...classes]),
      owner,
    })
  }

  return { urls: sortSitemapUrls(urls), titleByRoute, mountRoute, mainLocale }
}
