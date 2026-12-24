/**
 * Which client owns the canonical URLs for each region (#634): the one claiming it
 * (`canonical.owned` plus `region`, unique per region by `validateCanonicalOwnership`),
 * else its **nearest** owning ancestor — Greater London under `sahajayogalondon.co.uk`,
 * not `sahajayoga.org.uk`. The Install tab's claim sets that flag, VerifyEmbeds clears it.
 *
 * **Host, mount and routing shape come from the address's own record in `canonical.pages`
 * and the `routingProbe` verdict beside it, never from what managers typed into `site`.**
 * Only the verification job writes `verified`, from the page it loaded, so neither a
 * manager nor a forged report can reshape a public URL.
 */
import type { PayloadRequest, Where } from 'payload'

import type { RoutingMode } from '@/lib/clients/canonical'
import type { MapPage, MapPagesClient } from '@/lib/clients/mapPages'
import { countingPages, setupPageLocale } from '@/lib/clients/mapPages'
import type { OwnershipFields } from '@/lib/clients/site'
import { setupPageRecord, verifiedHomeHost } from '@/lib/clients/site'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

import { canonicalTargetForHost } from './canonicalUrl'
import { getRegionTree } from './regionTree'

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
  /** The locale the primary page speaks ({@link setupPageLocale}), which its own canonical speaks. */
  language: string
  /** The page that counts for each language, the primary page's own included (`mapPages.ts`). */
  pages: ReadonlyMap<string, MapPage>
}

/** The `clients` row shape these resolvers read: its map pages, plus what ownership reads. */
export interface ClientRow extends MapPagesClient {
  id: number
  region?: unknown
  enabled?: boolean | null
  canonical?: OwnershipFields['canonical']
}

/** `req.context` key for the per-request ownership memo. */
const OWNERS_MEMO_KEY = 'atlas:regionOwners'

/** `req.context` key for the per-request canonical-fallback memo. */
const FALLBACK_MEMO_KEY = 'atlas:canonicalFallbackOwner'

/** `req.context` key for the per-request `sy-atlas-config` fallback-client memo. */
const FALLBACK_CLIENT_MEMO_KEY = 'atlas:canonicalFallbackClientId'

/**
 * ⚠ **The one definition of region ownership**, as `where` clauses — with
 * {@link canonicalOwnerFrom} for the verified host, `ownedHost` (`@/lib/clients/site`)
 * for a row in hand. Canonical URLs, the sitemap, the SEO root, the fallback client and
 * registrant emails all read it, so a condition added to one alone leaves the rest stale.
 */
export const CANONICAL_ELIGIBLE = [
  { 'canonical.owned': { equals: true } },
  // An inactive service has not been signed off: a correctness rule, not a read mode.
  { enabled: { equals: true } },
] as const

/**
 * The clients that directly claim a region (`clients.region`), keyed by that region's id:
 * `eligible` narrows the rows, `ownerFrom` says what a row owns or `undefined` for
 * nothing. Canonical ownership and mailing-list ownership (`mailingListOwners.ts`) both
 * load through here, so they share one tie-break.
 *
 * One extra query per request, about 31 rows, deliberately unoptimized: a process-level
 * cache needs invalidation across instances, and denormalizing the owner onto 595 regions
 * needs a sync hook that can drift. Revisit at an order of magnitude more clients.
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
    select: {
      region: true,
      canonical: true,
      embedMetadata: true,
      enabled: true,
      site: true,
      language: true,
    },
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
 * Canonical owners. An incomplete declaration owns nothing: with no *verified* host there
 * is no URL we are willing to publish, and rejecting the row here, before the ancestor
 * walk, is what lets the next ancestor up win instead of collapsing the whole subtree to
 * the We Meditate fallback because one client mid-chain is unusable.
 */
function loadDirectOwners(req: PayloadRequest): Promise<Map<number, CanonicalOwner>> {
  return loadRegionClaims(req, CANONICAL_ELIGIBLE, canonicalOwnerFrom)
}

/**
 * A `clients` row flattened to a {@link CanonicalOwner}, or `undefined` when it cannot
 * publish one. ⚠ **The verified page must still be the service's address:** `verified`
 * survives failures, so after a move it names the old page — where the key no longer
 * loads — until the new one verifies, and until then the row owns nothing.
 */
function canonicalOwnerFrom(row: ClientRow): CanonicalOwner | undefined {
  // The host must be a *bare* host, re-checked rather than trusted: the VerifyEmbeds job
  // writes this column with a raw UPDATE, so the JSON schema's domain rule never runs on
  // that write (`canonicalTargetForHost`).
  const domain = verifiedHomeHost(row)
  if (!domain) return undefined

  // Resolved once: the lookup parses the row's domain, and this runs for every owner on every
  // request that builds a canonical URL.
  const record = setupPageRecord(row)
  return {
    clientId: row.id,
    domain,
    regionId: relationId(row.region),
    mount: record?.verified?.mount ?? '/',
    // Derived, not reported (#644): the probe is what the host's server
    // actually does.
    routing: record?.routingProbe?.verdict ?? 'query',
    language: setupPageLocale(row),
    pages: countingPages(row),
  }
}

/**
 * The client that owns every region no other client claims (#652), named on
 * `sy-atlas-config` so the choice is content, not a deploy. An override, never a
 * replacement: unset, unpublished, not canonically enabled or with no verified host each
 * answer `undefined`, and every caller keeps the behavior it had before the field existed.
 */
async function loadCanonicalFallbackOwner(
  req: PayloadRequest,
): Promise<CanonicalOwner | undefined> {
  // ⚠ **Apply `CANONICAL_ELIGIBLE`, not `verified` alone.** Verification failure does
  // not clear `verified`, so a client the job has given up on would otherwise keep
  // speaking for every unclaimed page in the atlas. The reasoning is in
  // `src/endpoints/atlas/AGENTS.md`.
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
 * One client as a {@link CanonicalOwner}, or `undefined` when it may not publish a
 * canonical URL — for a missing, draft or canonically-disabled client too, which is why
 * this answers rather than throws.
 *
 * Exported for the two callers that hold a client already: the #652 fallback above, and
 * `GET /api/atlas/seo`'s root route, which publishes the **calling** client's own mount
 * (#739). Both must mean one thing by "eligible" — `CANONICAL_ELIGIBLE` plus a host we
 * will publish — or a third caller arrives with a rule of its own.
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
    select: { canonical: true, embedMetadata: true, site: true, region: true, language: true },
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
 * The canonical owner for every region, keyed by region id, resolved once per request.
 * A region with no owner in its ancestry is absent: the caller falls back to We Meditate.
 *
 * `memoizeOnRequest` stores the **promise**, not the resolved value: a bulk read issues
 * every document's afterRead concurrently, and a resolved-value cache would stampede. It
 * also evicts a failed load, so a later read in the same request can retry.
 *
 * Exported because the sitemap endpoint (#650) reads ownership the other way round —
 * which regions one client owns. Answering from this map, not from the client's own
 * `canonical.region`, drops a nearer client's subtree out of the ancestor's sitemap.
 */
export function getRegionOwners(req: PayloadRequest): Promise<Map<number, CanonicalOwner>> {
  return memoizeOnRequest(req, OWNERS_MEMO_KEY, () => loadRegionOwners(req))
}

/**
 * The owner whose pages a URL under `regionId` is built on: the region's own, or the #652
 * fallback's, or `undefined` for the We Meditate surface.
 *
 * ⚠ **The fallback read is deliberately after the early return.** `webUrl` resolves on
 * the afterRead of every region and every event, so an owned region must still cost exactly
 * the two queries it did before #652; only a region nothing claims pays for the
 * `sy-atlas-config` lookup, once per request.
 */
export async function ownerForRegion(
  req: PayloadRequest,
  regionId: number | null,
): Promise<CanonicalOwner | undefined> {
  const owner = regionId == null ? undefined : (await getRegionOwners(req)).get(regionId)
  if (owner && canonicalTargetForHost(owner, owner.routing)) return owner
  return getCanonicalFallbackOwner(req)
}
