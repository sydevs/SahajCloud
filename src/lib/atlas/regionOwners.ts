import type { CanonicalTarget } from './canonicalUrl'
import type { PayloadRequest, Where } from 'payload'

import type { RoutingMode } from '@/lib/clients/canonical'
import { verifiedHomeHost } from '@/lib/clients/site'
import { serverEnv } from '@/lib/env'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

import { buildCanonicalUrl, canonicalTargetForHost, canonicalUrlBase } from './canonicalUrl'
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
   * Its own page, the mount, **is** that region: the landing route (#1384).
   * Descendants of it carry the same owner but a different region id.
   */
  regionId: number | null
}

/** The `clients` row shape these resolvers read. */
export interface ClientRow {
  id: number
  region?: unknown
  enabled?: boolean | null
  /** The address the service is at now, which the verified page must still be. */
  site?: { domain?: string | null; page?: string | null } | null
  canonical?: {
    owned?: boolean | null
    verification?: {
      verified?: {
        domain?: string | null
        mount?: string | null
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
    select: { region: true, canonical: true, enabled: true, site: true },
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
 * {@link getCanonicalUrlBase} asks only when the region has no owner of
 * its own.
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
    select: { canonical: true, site: true, region: true },
    req,
  })

  const row = docs[0] as ClientRow | undefined
  return row ? canonicalOwnerFrom(row) : undefined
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
 * The canonical target for an owner: its own, or the env-var We Meditate
 * surface when it has none it can publish.
 *
 * That last rung routes by `path`. We Meditate mounts the widget on a real
 * page of its own (`/map`), rather than embedding it in someone else's.
 * That is also why `SAHAJATLAS_URL` is no longer a canonical base anywhere:
 * the Atlas host is `noindex` on three layers.
 *
 * **The #652 fallback client is passed here as the owner**, not alongside
 * one. It is the same `CanonicalOwner` shape a subtree owner has, and it
 * takes the same host check, so the two cannot disagree about what a
 * publishable canonical looks like. Precedence is the caller's business.
 * {@link getCanonicalUrlBase} settles it by not resolving the fallback at
 * all when the region has an owner.
 */
export function canonicalTargetFor(owner: CanonicalOwner | undefined): CanonicalTarget {
  // An owner whose verified host is not a bare host cannot make a
  // canonical URL — see `canonicalTargetForHost`. (A port survives
  // the origin check, which compares port-stripped hostnames.) Treat this
  // as no owner, rather than publishing a host nobody chose.
  const owned = owner ? canonicalTargetForHost(owner, owner.routing) : null
  if (owned) return owned

  return {
    origin: serverEnv.WEMEDITATE_WEB_URL,
    mount: serverEnv.WEMEDITATE_ATLAS_BASE_PATH,
    routing: 'path',
  }
}

/**
 * The base a document under `owner` builds its URL on: the owner's own, or the
 * #652 fallback's, or the We Meditate surface.
 *
 * **The fallback read is deliberately after the early return.** An owned
 * region resolves on exactly the two queries it did before #652. Only a
 * region nothing claims pays for the `sy-atlas-config` lookup, and then
 * only once per request.
 */
async function baseFor(
  req: PayloadRequest,
  owner: CanonicalOwner | undefined,
): Promise<string | null> {
  const owned = owner ? canonicalTargetForHost(owner, owner.routing) : null
  if (owned) return canonicalUrlBase(owned)

  return canonicalUrlBase(canonicalTargetFor(await getCanonicalFallbackOwner(req)))
}

/**
 * Resolve the `webUrl` base for a region: everything before the region path.
 *
 * `Events` composes its URL from this, and `Regions` from
 * {@link getRegionWebUrlTarget}, which differs only for the region a client
 * owns. Both go through one resolution, so an event and its region cannot
 * resolve to different owners. This returns `null` when the owner's record
 * cannot make a valid URL, which reads the field as `null`, rather than
 * emitting a broken one.
 */
export async function getCanonicalUrlBase(
  req: PayloadRequest,
  regionId: number | null,
): Promise<string | null> {
  const owner = regionId == null ? undefined : (await getRegionOwners(req)).get(regionId)
  return baseFor(req, owner)
}

/**
 * The region `clientId` claims as its own, whose page is its mount (#1384), or
 * `null`. Read off the resolved ownership map, so a client that cannot publish
 * a canonical, and the loser of a duplicate claim (the lower id wins), both
 * read as none — the same rule every canonical URL follows.
 *
 * `clientId` is optional because an unauthenticated caller has none, and it
 * matches no owner, which is the answer either way.
 */
export function homeRegionId(
  ownerById: ReadonlyMap<number, CanonicalOwner>,
  clientId: number | undefined,
): number | null {
  for (const [regionId, owner] of ownerById) {
    if (owner.clientId === clientId && owner.regionId === regionId) return regionId
  }
  return null
}

/**
 * The region `owner` calls home and its route, or `undefined` when it has none
 * it may publish (see {@link homeRegionId}).
 */
export async function getHomeRegion(
  req: PayloadRequest,
  owner: CanonicalOwner | undefined,
): Promise<{ id: number; webPath: string } | undefined> {
  if (!owner || owner.regionId == null) return undefined
  const [owners, { pathById }] = await Promise.all([getRegionOwners(req), getRegionTree(req)])
  const id = homeRegionId(owners, owner.clientId)
  const webPath = id == null ? undefined : pathById.get(id)
  return id != null && webPath ? { id, webPath } : undefined
}

/**
 * What `publicUrlFields` builds a region's `webUrl` from: the base to append
 * its path to, or `{ url }` — the finished URL — for the region a client owns,
 * whose page **is** the client's mount (#1384). The landing decision is
 * `buildCanonicalUrl`'s, so it is the one the shared URL contract pins.
 */
export async function getRegionWebUrlTarget(
  req: PayloadRequest,
  regionId: number | null,
): Promise<string | { url: string } | null> {
  if (regionId == null) return getCanonicalUrlBase(req, null)

  const [owners, { pathById }] = await Promise.all([getRegionOwners(req), getRegionTree(req)])
  const owner = owners.get(regionId)
  const target = owner?.regionId === regionId ? canonicalTargetForHost(owner, owner.routing) : null
  const path = pathById.get(regionId)
  if (target && path) {
    const url = buildCanonicalUrl({ ...target, landing: path }, path)
    return url === null ? null : { url }
  }
  return baseFor(req, owner)
}

/**
 * A region's full canonical URL: its owner's base plus its own web path, or
 * the owner's mount page for the region the owner claims, or `null` when
 * either half is missing.
 *
 * This is the same composition that {@link getRegionWebUrlTarget}'s callers
 * perform inside `publicUrlFields`, hoisted here so a caller that needs the
 * URL of a region it did **not** read (an ancestor named only by id, for
 * example a breadcrumb rung) does not have to re-derive it. Resolving per
 * region, rather than reusing the terminal document's base, is the whole
 * point: ownership is per-subtree, so `/gb` and `/gb/greater-london`
 * legitimately live on different domains, and a breadcrumb that assumed
 * one base would link the ancestor to a page that does not exist.
 *
 * This costs no extra query. Both halves are per-request memoized maps.
 */
export async function getCanonicalUrlForRegion(
  req: PayloadRequest,
  regionId: number,
): Promise<string | null> {
  const [target, { pathById }] = await Promise.all([
    getRegionWebUrlTarget(req, regionId),
    getRegionTree(req),
  ])
  if (target !== null && typeof target === 'object') return target.url
  const path = pathById.get(regionId)
  return target === null || path === undefined ? null : `${target}${path}`
}
