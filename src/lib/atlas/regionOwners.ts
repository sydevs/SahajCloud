import type { CanonicalTarget } from './canonicalUrl'
import type { PayloadRequest, Where } from 'payload'

import type { RoutingMode } from '@/lib/clients/canonical'
import { isHomeRoute } from '@/lib/clients/canonical'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { PageAddress } from '@/lib/clients/languagePages'
import { countingLanguagePages } from '@/lib/clients/languagePages'
import { isPrimaryPage, pageOf, verifiedHomeHost } from '@/lib/clients/site'
import { serverEnv } from '@/lib/env'
import { DEFAULT_LOCALE, localeForLanguage } from '@/lib/locales'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { ClientLanguagePageChoices, ClientLanguagePages } from '@/payload-types'

import { buildCanonicalUrl, canonicalTargetForHost } from './canonicalUrl'
import { getRegionTree } from './regionTree'

/**
 * Which client owns the canonical URLs for each region (#634).
 *
 * A client owns one region (`canonical.owned` and `region`, enforced unique per
 * region by `validateCanonicalOwnership`). The flag is the server's: the
 * Install tab's claim sets it, and the VerifyEmbeds job clears it after
 * repeated failures. That ownership then covers the whole
 * subtree beneath it. A sub-region, and an event inside it, resolve to the
 * same owner, with the **nearest** ancestor winning over a more distant
 * one: Greater London under `sahajayogalondon.co.uk`, not
 * `sahajayoga.org.uk`.
 *
 * **The host and mount come from `canonical.verification.verified`, and the
 * routing shape from the `routingProbe` verdict beside it — never from the
 * service's own `site`.** `site` is what its managers typed. Only the
 * verification job writes `verified`, from what it observed loading the page
 * itself, so neither a manager nor a forged report can reshape a public URL. An
 * owning client whose page has not verified therefore owns nothing, and falls
 * through to the next ancestor.
 *
 * This loads lazily, and memoizes separately from the region tree, so a
 * read that only wants `webPath` (the widget's geojson feed selects
 * `webPath`, not `webUrl`) still issues exactly one query, and never looks
 * at ownership.
 */

/** A client's canonical-URL declaration, flattened to what the builder needs. */
export interface CanonicalOwner {
  /** The owning client, so a resolution can be traced back to its record. */
  clientId: number
  /** Bare host — no scheme, no path. */
  domain: string
  /** The page the widget is mounted on. May carry a query string. */
  mount: string
  routing: RoutingMode
  /**
   * The region this client claims itself (`clients.region`) — its home region.
   * Its own page, the mount, **is** that region: its home view (#1384).
   * Descendants of it carry the same owner but a different region id.
   */
  regionId: number | null
  /** The locale the primary page speaks (`Clients.language`, `en` when unset), which its own canonical speaks. */
  language: string
  /**
   * The primary page's home view as its marker attested it, or `null` when its script names
   * none and the home region is the home view (sydevs/SahajAtlasWeb#667).
   */
  home: string | null
  /** The page that counts for each other language, keyed by locale code (`languagePages.ts`). */
  pages: ReadonlyMap<string, PageAddress>
}

/** The `clients` row shape these resolvers read. */
export interface ClientRow {
  id: number
  region?: unknown
  enabled?: boolean | null
  /** The address the service is at now, which the verified page must still be. */
  site?: {
    domain?: string | null
    page?: string | null
    languagePages?: ClientLanguagePageChoices
  } | null
  language?: string | null
  embedMetadata?: EmbedMetadata | null
  canonical?: {
    owned?: boolean | null
    pages?: ClientLanguagePages | null
    verification?: {
      verified?: {
        domain?: string | null
        mount?: string | null
        home?: string | null
      } | null
      /** What the CMS observed about the host's own server — the routing verdict. */
      routingProbe?: { verdict?: RoutingMode | null } | null
    } | null
  } | null
}

/** `req.context` key for the per-request ownership memo. */
const OWNERS_MEMO_KEY = 'atlas:regionOwners'

/** `req.context` key for the per-request canonical-fallback memo. */
const FALLBACK_MEMO_KEY = 'atlas:canonicalFallbackOwner'

/** `req.context` key for the per-request `sy-atlas-config` fallback-client memo. */
const FALLBACK_CLIENT_MEMO_KEY = 'atlas:canonicalFallbackClientId'

/**
 * Which clients may own a canonical, as `where` clauses.
 *
 * ⚠ **The one definition of region ownership**, with {@link canonicalOwnerFrom}
 * for the verified host it publishes on and `ownedHost` (`@/lib/clients/site`) for a row
 * already in hand. Every reader applies these — canonical URLs, the sitemap,
 * the SEO root, the fallback client, registrant emails — so a third condition
 * added to only one of them would let that reader keep the old rule. An
 * inactive service has not been signed off, which is a correctness rule, not a
 * read mode.
 */
const CANONICAL_ELIGIBLE = [
  { 'canonical.owned': { equals: true } },
  { enabled: { equals: true } },
] as const

/**
 * The clients that directly claim a region (`clients.region`), keyed by that
 * region's id, under one notion of ownership: `eligible` narrows the rows and
 * `ownerFrom` says what a row owns, or `undefined` when it owns nothing.
 * Canonical ownership and mailing-list ownership (`mailingListOwners.ts`) both
 * load through here, so they share one tie-break.
 *
 * One extra query per request, about 31 rows, deliberately unoptimized. A
 * process-level cache would need invalidation across instances, and
 * denormalizing the owner onto 595 regions would need a sync hook that can
 * drift. Revisit only if the client count grows by an order of magnitude.
 *
 * Read without `req`, for the reason `getCanonicalFallbackClientId` gives.
 */
export async function loadRegionClaims<Owner>(
  req: PayloadRequest,
  eligible: readonly Where[],
  ownerFrom: (row: ClientRow) => Owner | undefined,
): Promise<Map<number, Owner>> {
  const { docs } = await req.payload.find({
    collection: 'clients',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    // Ascending id. If two clients ever claim one region — canonical
    // uniqueness is enforced, but data can predate a hook — the winner stays
    // stable across requests, instead of depending on row order.
    sort: 'id',
    where: { and: [...eligible, { region: { exists: true } }] },
    select: { region: true, canonical: true, enabled: true, site: true, language: true },
  })

  const owners = new Map<number, Owner>()
  for (const row of docs as ClientRow[]) {
    const regionId = relationId(row.region)
    if (regionId == null || owners.has(regionId)) continue
    // A row that owns nothing falls through, so the next ancestor up wins.
    const owner = ownerFrom(row)
    if (owner !== undefined) owners.set(regionId, owner)
  }
  return owners
}

/**
 * Canonical owners. An incomplete declaration owns nothing: without a
 * *verified* host there is no URL we are willing to publish, and it is better
 * to fall through to the next ancestor (or We Meditate) than to emit a
 * canonical URL pointing at a page we have never confirmed runs the widget.
 *
 * The host must also be a *bare* host, checked in `canonicalOwnerFrom` rather
 * than trusted. The VerifyEmbeds job writes this column with a raw UPDATE, so
 * the JSON schema's domain rule never runs on that write (see
 * `canonicalTargetForHost`). Rejecting it before the ancestor walk rather than
 * after is what makes the next ancestor up win, instead of collapsing the whole
 * subtree to the We Meditate fallback because one client mid-chain is unusable.
 */
function loadDirectOwners(req: PayloadRequest): Promise<Map<number, CanonicalOwner>> {
  return loadRegionClaims(req, CANONICAL_ELIGIBLE, canonicalOwnerFrom)
}

/**
 * A `clients` row flattened to a {@link CanonicalOwner}, or `undefined` when
 * it cannot publish one.
 *
 * The subtree owners above and the canonical fallback below share this, so
 * "verified enough to name a public URL" means the identical thing in both
 * directions. The domain check is the load-bearing half. See the comment
 * in {@link loadDirectOwners} for why this re-checks it, rather than
 * trusting it.
 *
 * ⚠ **The verified page must still be the service's address.** `verified` is
 * kept through failures, so after a move it names the old page — where the key
 * no longer loads — until the new page verifies. Until then the row owns
 * nothing, and its region falls through to the next ancestor.
 */
function canonicalOwnerFrom(row: ClientRow): CanonicalOwner | undefined {
  const domain = verifiedHomeHost(row)
  if (!domain) return undefined

  return {
    clientId: row.id,
    domain,
    regionId: relationId(row.region),
    mount: row.canonical?.verification?.verified?.mount ?? '/',
    // Derived, not reported (#644): the probe is what the host's server
    // actually does. The resolver reads the row with its own `select`, which
    // does not run the `canonical.routing` hook, so the default is applied here.
    routing: row.canonical?.verification?.routingProbe?.verdict ?? 'query',
    language: localeForLanguage(row.language),
    home: isHomeRoute(row.canonical?.verification?.verified?.home)
      ? row.canonical.verification.verified.home
      : null,
    pages: countingLanguagePages({
      pages: row.canonical?.pages,
      choices: row.site?.languagePages,
      site: row.site,
      primaryLanguage: row.language,
    }),
  }
}

/**
 * The client that owns every region no other client claims (#652), or
 * `undefined` when the fallback is still the env-var We Meditate surface.
 *
 * This is named on `sy-atlas-config`, so making the fallback ownable is a
 * content decision, not a deploy. Because ownership then covers the whole
 * tree, those regions also gain a sitemap to appear in. Two queries: the
 * global, then the row it names.
 *
 * **An override, never a replacement.** When unset, unpublished, not
 * canonically enabled, or with no verified host, this answers `undefined`,
 * and every caller keeps the behavior it had before the field existed.
 *
 * ⚠ **Apply `CANONICAL_ELIGIBLE`, not `verified` alone.** Verification
 * failure does not clear `verified`, so a client the job has given up on
 * would otherwise keep speaking for every unclaimed page in the atlas.
 *
 * ⚠ **Read lazily**, only where the answer can change one thing.
 * `sy-atlas-config` backs no other read on the `webUrl` path, and `webUrl`
 * resolves on the afterRead of every region and every event.
 * {@link ownerForRegion} asks only when the region has no owner of its own.
 *
 * The reasoning behind both points is in `src/endpoints/atlas/AGENTS.md`.
 */
async function loadCanonicalFallbackOwner(
  req: PayloadRequest,
): Promise<CanonicalOwner | undefined> {
  return canonicalOwnerForClient(req, await getCanonicalFallbackClientId(req))
}

/**
 * The client `sy-atlas-config` names as the fallback, eligible or not, read
 * once per request. Canonical ownership and the mailing-list fallback
 * (`mailingListOwners.ts`) each apply their own eligibility to it.
 *
 * Read without `req`: both callers resolve on an Events write's response, and a
 * nested read joining that open transaction can roll the write back (#641).
 */
export function getCanonicalFallbackClientId(req: PayloadRequest): Promise<number | null> {
  return memoizeOnRequest(req, FALLBACK_CLIENT_MEMO_KEY, async () => {
    const config = await req.payload.findGlobal({
      slug: 'sy-atlas-config',
      depth: 0,
      overrideAccess: true,
    })
    return relationId(config.canonicalFallbackClient)
  })
}

/**
 * One client as a {@link CanonicalOwner}, or `undefined` when it may not
 * publish a canonical URL.
 *
 * Exported because two callers ask this about a client they already have in
 * hand, rather than walking the region tree to find one: the #652 fallback
 * client above, and `GET /api/atlas/seo`'s root route, which publishes the
 * **calling** client's own mount page (#739). Both must mean the identical
 * thing by "eligible" — `CANONICAL_ELIGIBLE` plus a host we are willing to
 * publish — or the third caller this file's own comment warns about arrives
 * with a rule of its own.
 *
 * The read is by id, one indexed row, and answers `undefined` rather than
 * throwing for a missing, draft, or canonically-disabled client.
 */
export async function canonicalOwnerForClient(
  req: PayloadRequest,
  clientId: number | null | undefined,
): Promise<CanonicalOwner | undefined> {
  if (clientId == null) return undefined

  const { docs } = await req.payload.find({
    collection: 'clients',
    where: { and: [{ id: { equals: clientId } }, ...CANONICAL_ELIGIBLE] },
    limit: 1,
    depth: 0,
    pagination: false,
    overrideAccess: true,
    select: { canonical: true, site: true, region: true, language: true },
    req,
  })

  const row = docs[0] as ClientRow | undefined
  return withHomeOverride(req, row ? canonicalOwnerFrom(row) : undefined)
}

/** The canonical fallback client for this request, resolved once. */
export function getCanonicalFallbackOwner(
  req: PayloadRequest,
): Promise<CanonicalOwner | undefined> {
  return memoizeOnRequest(req, FALLBACK_MEMO_KEY, () => loadCanonicalFallbackOwner(req))
}

/**
 * Resolve each region to its nearest owning ancestor.
 *
 * This walks every region's chain from self to root, and takes the first
 * hit, so the most specific declaration wins. One pass over the tree, with
 * a chain depth of 4 or fewer (country, region, area, venue), so this stays O(n).
 *
 * Pure, and separate from the query above, so precedence is unit-testable
 * without a database. Generic because mailing-list ownership
 * (`mailingListOwners.ts`) walks the same chains with a different owner.
 */
export function resolveOwnersByRegion<Owner>(
  chainById: Map<number, number[]>,
  directOwners: Map<number, Owner>,
): Map<number, Owner> {
  const ownerById = new Map<number, Owner>()
  if (directOwners.size === 0) return ownerById

  for (const [regionId, chain] of chainById) {
    for (let i = chain.length - 1; i >= 0; i--) {
      const owner = directOwners.get(chain[i])
      if (owner) {
        ownerById.set(regionId, owner)
        break
      }
    }
  }
  return ownerById
}

async function loadRegionOwners(req: PayloadRequest): Promise<Map<number, CanonicalOwner>> {
  // The region tree is already memoized, so this is one `clients` query on
  // top of the one `regions` query a path read pays for — two in total,
  // whatever the number of documents being resolved.
  const [{ chainById }, directOwners] = await Promise.all([
    getRegionTree(req),
    loadDirectOwners(req),
  ])
  return resolveOwnersByRegion(chainById, directOwners)
}

/**
 * The canonical owner for every region, keyed by region id, resolved once
 * per request. A region with no owner anywhere in its ancestry is simply
 * absent, and the caller falls back to the We Meditate surface.
 *
 * `memoizeOnRequest` stores the **promise**, not the resolved value. A bulk
 * read issues every document's afterRead concurrently, and a resolved-value
 * cache would stampede under that. It also evicts a failed load, so a
 * later read in the same request can retry.
 *
 * This is exported because ownership is also read in the **other
 * direction**. The sitemap endpoint (#650) asks which regions one client
 * owns, rather than which client owns one region. Answering that from this
 * map, rather than from a client's own `canonical.region`, is what makes a
 * nearer client's subtree drop out of the ancestor's sitemap, exactly as it
 * drops out of its canonical URLs.
 */
export function getRegionOwners(req: PayloadRequest): Promise<Map<number, CanonicalOwner>> {
  return memoizeOnRequest(req, OWNERS_MEMO_KEY, () => loadRegionOwners(req))
}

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

const HOME_OVERRIDE_KEY = 'atlas:homeOverride'

/**
 * The home view the requesting page says it shows, for this request only: the `home` a host
 * sends beside `page` on `/api/atlas/seo` and `/api/atlas/sitemap` (sydevs/SahajAtlasWordpress#117).
 *
 * The page's own script is the authority on its home view, and the stored one lags it by up to a
 * night, so a host that knows it sends it rather than rewriting our answer. It moves only the
 * caller's own page — `page` matched to its primary page, or to the page counting for a language,
 * and the primary when `page` is absent — so no other service's URLs can change. Both answers are
 * edge-cached per URL and per key.
 */
interface HomeOverride {
  clientId: number
  /** The requesting page, host normalized; `null` for the primary page. */
  page: { host: string; mount: string } | null
  /** `null` when the page names none, and the region the service claims is its home view. */
  home: string | null
}

/**
 * Records the home view the calling service says `page` shows. An empty `home` says the page
 * names none. Any other value that is not a route is ignored, as an unknown `page` is: the host
 * cannot fix either mid-render, and the stored home view still answers.
 */
export function setHomeOverride(
  req: PayloadRequest,
  params: { page?: string; home?: string },
): void {
  if (req.user?.collection !== 'clients' || typeof req.user.id !== 'number') return
  const { page, home } = params
  if (home !== '' && !isHomeRoute(home)) return
  const override: HomeOverride = {
    clientId: req.user.id,
    page: page ? pageOf(page) : null,
    home: home || null,
  }
  req.context = Object.assign(req.context ?? {}, { [HOME_OVERRIDE_KEY]: override })
}

/** The override for this request, when it is `clientId`'s. */
export function getHomeOverride(
  req: PayloadRequest,
  clientId: number | null | undefined,
): HomeOverride | undefined {
  const override = req.context?.[HOME_OVERRIDE_KEY] as HomeOverride | undefined
  return override && override.clientId === clientId ? override : undefined
}

/** `owner` with the requesting page's home view, when the request carries one for it. */
function withHomeOverride<T extends CanonicalOwner | undefined>(req: PayloadRequest, owner: T): T {
  const override = owner && getHomeOverride(req, owner.clientId)
  if (!owner || !override) return owner
  const { page, home } = override
  const isPage = (address: { domain: string; mount: string }) =>
    !!page && isPrimaryPage({ domain: address.domain, page: address.mount }, page.host, page.mount)
  if (!page || isPage(owner)) return { ...owner, home }

  for (const [locale, address] of owner.pages) {
    if (isPage(address)) {
      return { ...owner, pages: new Map(owner.pages).set(locale, { ...address, home }) }
    }
  }
  return owner
}

/**
 * The route `owner`'s primary page shows bare: its script's `home`, else the region it claims.
 * `undefined` when it shows the world list.
 */
export function ownerHomeRoute(
  owner: CanonicalOwner,
  pathById: ReadonlyMap<number, string>,
): string | undefined {
  return owner.home ?? (owner.regionId == null ? undefined : pathById.get(owner.regionId))
}

/**
 * The page `owner` publishes `locale` on, as a target — its primary page for the primary's own
 * language, or for no language at all, and the page counting for any other — or `null` when it
 * has none there it may publish.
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
  if (!owner) return null
  const region = owner.regionId == null ? undefined : pathById.get(owner.regionId)

  if (!locale || locale === owner.language) {
    // An owner whose verified host is not a bare host cannot make a canonical URL — see
    // `canonicalTargetForHost` — and reads as no owner, rather than publishing a host nobody chose.
    const primary = canonicalTargetForHost(owner, owner.routing)
    const home = homeView ? ownerHomeRoute(owner, pathById) : undefined
    return primary && home ? { ...primary, home } : primary
  }

  const page = owner.pages.get(locale)
  if (!page) return null
  const target = canonicalTargetForHost(page, page.routing)
  const home = homeView ? (page.home ?? region) : undefined
  return target && home ? { ...target, home } : target
}

/**
 * The owner whose pages a URL under `regionId` is built on: the region's own, or the #652
 * fallback's, or `undefined` for the We Meditate surface.
 *
 * **The fallback read is deliberately after the early return.** An owned region resolves on
 * exactly the two queries it did before #652. Only a region nothing claims pays for the
 * `sy-atlas-config` lookup, and then only once per request.
 */
async function ownerForRegion(
  req: PayloadRequest,
  regionId: number | null,
): Promise<CanonicalOwner | undefined> {
  const owner = regionId == null ? undefined : (await getRegionOwners(req)).get(regionId)
  if (owner && canonicalTargetForHost(owner, owner.routing)) return withHomeOverride(req, owner)
  return getCanonicalFallbackOwner(req)
}

/**
 * The canonical URL of `webPath` — a region's or an event's — under the owner of `regionId`, on
 * its page in `locale` (its primary page when `locale` is omitted, which is `webUrl` on Regions
 * and Events, read by emails and the sitemap), else We Meditate's page in it. `null` when the
 * owner's record cannot make a valid URL.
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
): Promise<string | null> {
  const [owner, { pathById }] = await Promise.all([
    ownerForRegion(req, regionId),
    getRegionTree(req),
  ])
  return buildCanonicalUrl(
    ownerPageTarget(owner, locale, pathById) ?? weMeditateTarget(locale),
    webPath,
  )
}

/** One `<link rel="alternate">` row. */
export interface PageAlternate {
  hreflang: string
  href: string
}

/** A route's URL in one language, and in every language a host can link to beside it. */
export interface LocalizedUrls {
  canonical: string | null
  alternates: PageAlternate[]
}

/**
 * `webPath`'s URL in `locale`, and its alternates, on `owner`'s pages (sydevs/SahajAtlasWeb#667).
 *
 * Each language is the owner's page in it, and otherwise We Meditate's page in it — never a
 * `?locale=` copy of the owner's own page. `x-default` is the owner's primary page, else We
 * Meditate's English one. No canonical means no alternates: a cluster of guesses is worse than none.
 */
export function localizedUrlsFor(args: {
  owner: CanonicalOwner | undefined
  pathById: ReadonlyMap<number, string>
  webPath: string
  locale: string
  locales: readonly string[]
  /** {@link ownerPageTarget}'s, for every page here. */
  homeView?: boolean
}): LocalizedUrls {
  const { owner, pathById, webPath, locale, locales, homeView } = args
  const urlIn = (code: string | null) =>
    buildCanonicalUrl(
      ownerPageTarget(owner, code, pathById, homeView) ?? weMeditateTarget(code),
      webPath,
    )

  const canonical = urlIn(locale)
  const xDefault = buildCanonicalUrl(
    ownerPageTarget(owner, null, pathById, homeView) ?? weMeditateTarget(),
    webPath,
  )
  if (!canonical || !xDefault) return { canonical, alternates: [] }

  const alternates: PageAlternate[] = []
  for (const code of locales) {
    const href = urlIn(code)
    if (href) alternates.push({ hreflang: code, href })
  }
  alternates.push({ hreflang: 'x-default', href: xDefault })
  return { canonical, alternates }
}

/** {@link localizedUrlsFor} for a route under `regionId`, on that region's owner. */
export async function getLocalizedUrls(
  req: PayloadRequest,
  args: { regionId: number | null; webPath: string; locale: string; locales: readonly string[] },
): Promise<LocalizedUrls> {
  const [owner, { pathById }] = await Promise.all([
    ownerForRegion(req, args.regionId),
    getRegionTree(req),
  ])
  return localizedUrlsFor({ ...args, owner, pathById })
}

/** A region's URL in `locale`, from its id alone — a breadcrumb rung. */
export async function getLocalizedUrlForRegion(
  req: PayloadRequest,
  regionId: number,
  locale: string,
): Promise<string | null> {
  const webPath = (await getRegionTree(req)).pathById.get(regionId)
  return webPath === undefined ? null : getCanonicalUrl(req, regionId, webPath, locale)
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
): Promise<string | null> {
  const [owners, { pathById }] = await Promise.all([getRegionOwners(req), getRegionTree(req)])
  for (const [regionId, owner] of owners) {
    if (owner.clientId === clientId && owner.regionId === regionId) {
      return ownerHomeRoute(withHomeOverride(req, owner), pathById) ?? null
    }
  }
  return null
}
