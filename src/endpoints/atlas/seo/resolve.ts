import type { AtlasRouteTarget } from './atlasRoute'
import type { AtlasSeoBreadcrumb, AtlasSeoEventCard } from '../../responseTypes'
import type { PayloadRequest, SelectType } from 'payload'

import { APIError } from 'payload'

import { WORLD_ROUTE } from '@/lib/atlas/canonicalUrl'
import { getCanonicalUrl, getLocalizedUrls, localizedUrlsFor } from '@/lib/atlas/ownerPages'
import { canonicalOwnerForClient } from '@/lib/atlas/regionOwners'
import { descendantRegionIds, getRegionTree } from '@/lib/atlas/regionTree'
import type { RequestingPage } from '@/lib/atlas/requestingPage'
import { withRequestingPage } from '@/lib/atlas/requestingPage'
import type { LocaleCode } from '@/lib/locales'
import { EVENT_IMAGE_LIMIT, readEventImages } from '@/lib/utilities/eventImages'
import { relationId } from '@/lib/utilities/relationId'
import type { Event, Region } from '@/payload-types'

import { currentClassesIn, languagesOf } from '../currentClasses'
import { getAtlasLocales } from './atlasLocales'
import { parseAtlasRoute } from './atlasRoute'
import { callerHomeRoute } from './callerHome'
import { getRootSeoStrings } from './rootStrings'
import {
  type AtlasSeoDocument,
  buildEventSeo,
  buildRegionSeo,
  buildRootSeo,
  eventCard,
  seoImages,
} from './seoDocument'

/**
 * Resolve one atlas route into the SEO document that describes it — the one
 * resolution `GET /api/atlas/seo` and `GET /api/atlas/wix/route` (#1055) both
 * serialize, so no host's `<title>` and canonical describe different documents.
 *
 * Every read forwards the caller's `req` with `overrideAccess: false`, so
 * published-only access and project visibility apply.
 */

/**
 * How many classes a region's listing carries.
 *
 * A region page exists to be indexable, and a bounded list of its classes is
 * what makes it worth indexing — but a country resolves to every class beneath
 * it, and a `<head>` request should not become an unbounded feed. `eventCount`
 * always reports the true total, so a consumer can tell a full list from a
 * capped one instead of silently rendering a partial page as a complete one.
 */
const REGION_EVENT_LIMIT = 50

/**
 * Fields a region's own read needs. `webPath` is virtual and derives from the document id alone,
 * so nothing extra has to be co-selected for it. Not `webUrl`: every URL here is resolved below,
 * through the same resolver its hook runs, so selecting it would resolve each one twice (#1386).
 */
const REGION_SELECT: SelectType = {
  name: true,
  slug: true,
  subtitle: true,
  level: true,
  webPath: true,
}

/**
 * Fields a listing card needs. `region` and `_status` back `webPath`; that field declares both, so
 * `virtualFieldsPlugin` keeps them present even when a caller selects it without them.
 */
const EVENT_CARD_SELECT: SelectType = {
  title: true,
  eventType: true,
  address: true,
  inactive: true,
  schedule: true,
  region: true,
  languages: true,
  webPath: true,
}

/** An event's own page: the card plus what only that page renders. */
const EVENT_SELECT: SelectType = {
  ...EVENT_CARD_SELECT,
  description: true,
  website: true,
  images: true,
  onlineUrl: true,
}

/**
 * The region ancestry as breadcrumb rungs, root first, each on `locale`'s page.
 *
 * Each rung resolves **its own** canonical URL rather than reusing the terminal
 * document's base: ownership is per-subtree, so `/gb` and `/gb/greater-london`
 * legitimately live on different domains. Both halves are per-request memoized
 * maps, so this costs no additional query however deep the chain.
 */
async function regionBreadcrumbs(
  req: PayloadRequest,
  regionId: number,
  locale: LocaleCode,
  requesting: RequestingPage | undefined,
): Promise<AtlasSeoBreadcrumb[]> {
  const { chainById, pathById, nameById } = await getRegionTree(req)
  const chain = chainById.get(regionId) ?? [regionId]
  return Promise.all(
    chain.map(async (ancestorId) => {
      // `null`, not `''`, when the chain has a blank slug and no path can be
      // built — an empty string would render as a link back to the current
      // page.
      const route = pathById.get(ancestorId) ?? null
      const url = route && (await getCanonicalUrl(req, ancestorId, route, locale, requesting))
      return { name: nameById.get(ancestorId) ?? '', route, url }
    }),
  )
}

/**
 * Answer the atlas root — `/`, `/world`, and every bare view route (#739). Its copy is the
 * operator's, from `sy-atlas-translations` (see `./rootStrings`).
 *
 * **The bare page shows its home view** (sydevs/SahajAtlasWeb#667): the route the requesting
 * page's script names, else the region its service claims (`callerHomeRoute`). `/` then answers
 * that route's own document, and the world list is `/world`. Without a home view `/` and `/world`
 * are both the world list, whose route is `/`.
 *
 * The world list's canonical is **the caller's own page in `locale`**, else We Meditate's. Every
 * other route resolves its canonical through region ownership, because the document decides who
 * speaks for it; the world list names no document, so the only page it can describe is the one
 * asking. `canonicalOwnerForClient` is the one definition of when we will publish that page.
 * Falling through to the We Meditate surface is deliberate, and is **not** the region path's
 * fallback chain: the #652 fallback client speaks for regions nobody claims, and somebody else's
 * landing page is not one of those.
 */
async function rootSeo(
  req: PayloadRequest,
  locale: LocaleCode,
  world: boolean,
  requesting: RequestingPage | undefined,
): Promise<AtlasSeoDocument> {
  const home = await callerHomeRoute(req, requesting)
  const homeTarget = home ? parseAtlasRoute(home) : null
  const homeSeo =
    homeTarget && homeTarget.kind !== 'root'
      ? await resolveDocument(req, homeTarget, locale, requesting)
      : null
  if (homeSeo && !world) return homeSeo

  const [strings, locales, owner, { pathById }] = await Promise.all([
    getRootSeoStrings(req, locale),
    getAtlasLocales(req),
    canonicalOwnerForClient(req, req.user?.id).then((found) =>
      withRequestingPage(found, requesting),
    ),
    getRegionTree(req),
  ])
  const { canonical, alternates } = localizedUrlsFor({
    owner,
    pathById,
    webPath: '/',
    locale,
    locales,
    // A home view naming nothing that exists leaves the bare page on the world list.
    homeView: !!homeSeo,
  })
  return buildRootSeo({
    ...strings,
    canonical,
    alternates,
    locale,
    ...(homeSeo && { route: WORLD_ROUTE }),
  })
}

/** Answer a route that named a region. */
async function regionSeo(
  req: PayloadRequest,
  slug: string,
  locale: LocaleCode,
  requesting: RequestingPage | undefined,
): Promise<AtlasSeoDocument | null> {
  // A route is looked up by its globally-unique slug: one indexed equality.
  //
  // ⚠ **Not** `where['breadcrumbs.url'][equals]`, despite #640 having shipped
  // `generateURL` to enable exactly that. `breadcrumbs` is an *array*, and
  // Payload's `equals` on an array sub-field matches when **any** element
  // matches — so `/gb/london` matches every descendant of London as well as
  // London itself, and the row you get back is whichever the database returned
  // first. `tests/int/atlas-seo.int.spec.ts` caught this resolving a city route
  // to a venue two levels down. The stored `breadcrumbs.url` is still the right
  // denormalization; it is just not a unique key, and the slug already is.
  const { docs } = await req.payload.find({
    collection: 'regions',
    where: { slug: { equals: slug } },
    limit: 1,
    depth: 0,
    select: REGION_SELECT,
    locale,
    overrideAccess: false,
    req,
  })
  const region = docs[0] as Region | undefined
  if (!region) return null

  const { chainById } = await getRegionTree(req)
  // Events attach to a city **or** to a shared venue beneath it, so a city's
  // page lists its whole subtree — otherwise every class held at a shared venue
  // would be invisible on the page a seeker actually lands on.
  const regionIds = descendantRegionIds(chainById, region.id)

  // The document's own path, not the caller's string: a legacy or stale
  // prefix resolves here and is answered with the route it should have used.
  const route = region.webPath ?? `/${region.slug}`

  const [breadcrumbs, listing, locales] = await Promise.all([
    regionBreadcrumbs(req, region.id, locale, requesting),
    req.payload.find({
      collection: 'events',
      where: { region: { in: regionIds } },
      limit: REGION_EVENT_LIMIT,
      // Stable ordering, so the same region yields a byte-identical body on
      // every request and the edge cache is worth having. The stored English
      // `label`: the title itself is computed per reader and cannot sort.
      sort: 'label',
      depth: 0,
      select: EVENT_CARD_SELECT,
      locale,
      overrideAccess: false,
      req,
    }),
    // ^ Finished events drop out of that read without being asked for: the
    // `excludeFinishedEvents` beforeOperation hook ANDs its predicate onto the
    // list read, exactly as it does for `GET /api/events`. A region page
    // listing classes that have already ended would be the one surface
    // contradicting the feed.
    //
    // The enabled languages ride along rather than being awaited afterwards —
    // one more independent read, and the first caller in a request pays a real
    // round trip for it.
    getAtlasLocales(req),
  ])

  // Every class decides which languages the place is listed in, so a capped listing is not enough.
  const classes = listing.hasNextPage
    ? await currentClassesIn(req, regionIds, { languages: true })
    : (listing.docs as Event[])
  const urls = await getLocalizedUrls(req, {
    regionId: region.id,
    webPath: route,
    locale,
    locales,
    languages: languagesOf(classes),
    requesting,
  })

  // Each class's address in the reader's language, off the same memoized ownership maps.
  const events: AtlasSeoEventCard[] = await Promise.all(
    (listing.docs as Event[]).map(async (doc) => {
      const url = doc.webPath
        ? await getCanonicalUrl(req, relationId(doc.region), doc.webPath, locale, requesting)
        : null
      return eventCard(doc, { route: doc.webPath ?? null, url })
    }),
  )

  return buildRegionSeo({
    alternates: urls.alternates,
    id: region.id,
    name: region.name ?? '',
    subtitle: region.subtitle ?? null,
    level: region.level,
    route,
    canonical: urls.canonical,
    breadcrumbs,
    events,
    eventCount: listing.totalDocs,
    locale,
  })
}

/** Answer a route that named an event. */
async function eventSeo(
  req: PayloadRequest,
  target: Extract<AtlasRouteTarget, { kind: 'event' }>,
  locale: LocaleCode,
  requesting: RequestingPage | undefined,
): Promise<AtlasSeoDocument | null> {
  let event: Event
  try {
    // `depth: 0`, so `images` and `region` come back as ids. Letting Payload
    // populate them costs a whole extra `regions` read for a document reduced
    // to an id one line later, and an `images` read for the majority of classes
    // that have no photos — the images are fetched below, only when there are
    // any. `findByID` is exempt from the finished-event list filter, so an old
    // inbound link to a finished class still resolves: the same contract
    // `GET /api/events/{id}` keeps (#603).
    event = (await req.payload.findByID({
      collection: 'events',
      id: target.id,
      depth: 0,
      select: EVENT_SELECT,
      locale,
      overrideAccess: false,
      req,
    })) as Event
  } catch (error) {
    // A missing, unpublished or invisible event is "no such route" — the same
    // answer a bad slug gets, and never a 500.
    if (error instanceof APIError && error.status === 404) return null
    throw error
  }

  const imageIds = (event.images ?? [])
    .map((image) => relationId(image))
    .filter((id): id is number => id !== null)
    .slice(0, EVENT_IMAGE_LIMIT)

  const regionId = relationId(event.region)
  const route = event.webPath ?? `/${event.id}`

  // Independent reads, so they overlap. Each is skipped entirely when there is
  // nothing to fetch — most classes have no photos, and only a region-less
  // event has no ancestry.
  const [rawImages, breadcrumbs, ownUrl, urls] = await Promise.all([
    imageIds.length === 0
      ? Promise.resolve([])
      : readEventImages(imageIds, { payload: req.payload, overrideAccess: false, req }),
    regionId === null ? Promise.resolve([]) : regionBreadcrumbs(req, regionId, locale, requesting),
    getCanonicalUrl(req, regionId, route, locale, requesting),
    getAtlasLocales(req).then((locales) =>
      getLocalizedUrls(req, {
        regionId,
        webPath: route,
        locale,
        locales,
        languages: languagesOf([event]),
        requesting,
      }),
    ),
  ])
  const images = seoImages(rawImages)

  return buildEventSeo({
    alternates: urls.alternates,
    event,
    route,
    canonical: urls.canonical,
    // The event is the last rung of its own trail; the rungs above it are its
    // region's ancestry. In the reader's language like them, not the canonical.
    breadcrumbs: [...breadcrumbs, { name: event.title, route, url: ownUrl }],
    images,
    locale,
  })
}

/**
 * The resolution of one parsed route, or `null` when it names a region or event
 * that does not exist.
 */
export async function resolveAtlasSeo(args: {
  req: PayloadRequest
  target: AtlasRouteTarget
  locale: LocaleCode
  /** What the host said about the page asking, whose home view `/` means (sydevs/SahajAtlasWeb#667). */
  requesting?: RequestingPage
}): Promise<AtlasSeoDocument | null> {
  const { req, target, locale, requesting } = args
  // ⚠ **The root is the one route whose answer depends on who asked** (#739):
  // a caller resolving it for another client puts that client on `req.user`.
  if (target.kind === 'root') return rootSeo(req, locale, target.world === true, requesting)
  return resolveDocument(req, target, locale, requesting)
}

/** A route naming a region or an event. */
function resolveDocument(
  req: PayloadRequest,
  target: Exclude<AtlasRouteTarget, { kind: 'root' }>,
  locale: LocaleCode,
  requesting: RequestingPage | undefined,
): Promise<AtlasSeoDocument | null> {
  if (target.kind === 'region') {
    return regionSeo(req, target.slug, locale, requesting)
  }
  return eventSeo(req, target, locale, requesting)
}
