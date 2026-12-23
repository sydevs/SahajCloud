/**
 * The Regions tree, resolved once per request: every region's canonical Atlas web path,
 * and the ancestor chain each path was built from.
 *
 * `webPath` is the ordered slug chain of a region's ancestors and itself
 * (`/belgium/flanders/antwerp`). The nested-docs plugin already keeps a denormalized
 * `breadcrumbs` trail and re-saves descendants when ancestry changes, so this resolver only
 * maps that trail to *current* slugs: a rename shows on the next read, with no backfill.
 *
 * The chain is exposed beside the path because canonical ownership (`./regionOwners`) walks
 * it — computing it twice from the same breadcrumbs would be two ways to disagree.
 */
import type { GenerateURL, NestedDocsPluginConfig } from '@payloadcms/plugin-nested-docs/types'
import type { PayloadRequest } from 'payload'

import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { Region } from '@/payload-types'
import { asTrustedReq } from '@/plugins/usage/hooks'

/**
 * The nested-docs registration for Regions — **one definition**, imported by both
 * `payload.config.ts` and `tests/utils/testHelpers.ts`. The harness builds its own config,
 * so `generateURL` added only here left the integration suite reading `breadcrumbs.url: null`.
 *
 * `generateURL` makes the region path queryable — `where[breadcrumbs.url][equals]` in one
 * query, against a sub-field that already existed and was simply null.
 *
 * ⚠ Breadcrumbs populate on write, and the rows predating `generateURL` were backfilled
 * once (#634). A `url` still null now means a blank slug in the chain, which no resave
 * repairs — the cascade 400s on the invalid child. See `scripts/audit-region-slugs.ts`.
 */
export const REGION_NESTED_DOCS_CONFIG = {
  collections: ['regions'],
  // ⚠ Load-bearing, and not the no-op it reads as. The plugin looks for an
  // existing parent field at the top level only, and `Regions.parent` sits in
  // a tab — so without this key the plugin appends a second, hook-less
  // `parent` beside it, and `requireParent` guards the field nobody writes.
  parentFieldSlug: 'parent',
  generateLabel: (_docs: Array<Record<string, unknown>>, currentDoc: Record<string, unknown>) =>
    String(currentDoc?.name ?? ''),
  // Returns `undefined` — not `''` — when a slug in the chain is blank, leaving the
  // column NULL exactly as an unsupplied `generateURL` does. The plugin types this as
  // `string`, but its own default *is* `undefined`, so an absent path is a shape it already
  // handles; an empty string would be a value claiming to be a path.
  generateURL: ((docs: Array<Record<string, unknown>>) =>
    buildRegionPath(docs.map((doc) => doc.slug as string | null | undefined)) ??
    undefined) as GenerateURL,
} satisfies NestedDocsPluginConfig

/** The breadcrumb + slug shape this resolver reads off a region row. */
interface RegionRow {
  id: number
  slug?: string | null
  breadcrumbs?: Array<{ doc?: unknown }> | null
  level?: Region['level'] | null
}

/** Everything the single `regions` query yields, keyed by region id. */
export interface RegionTree {
  /** Canonical web path (`/belgium/flanders/antwerp`), absent when a segment is blank. */
  pathById: Map<number, string>
  /** Ordered ancestor ids, root → self. Always terminal-inclusive. */
  chainById: Map<number, number[]>
  levelById: Map<number, Region['level']>
}

/** The tree with every region's name, in the request's locale. */
export interface NamedRegionTree extends RegionTree {
  /**
   * Display name, for labelling an ancestor a caller resolved by id. Not the nested-docs
   * `breadcrumbs[].label`, which is not localized and refreshes only on re-save.
   */
  nameById: Map<number, string>
}

/** `req.context` key for the per-request tree memo. */
const TREE_MEMO_KEY = 'atlas:regionTree'

/**
 * Join an ordered chain of slugs into a canonical path, or `null` when any
 * segment is missing or blank.
 *
 * The single definition of "what a region path looks like", shared by this
 * resolver and the nested-docs `generateURL` that stores the same value on
 * `breadcrumbs.url` — so the canonical URL and the path *lookup* cannot
 * disagree. A gap (an ancestor with no slug) yields no path at all rather than
 * a `//`-containing one: a malformed canonical URL is worse than an absent one.
 */
export function buildRegionPath(slugs: Array<string | null | undefined>): string | null {
  if (slugs.length === 0) return null
  if (!slugs.every((slug): slug is string => typeof slug === 'string' && slug.length > 0))
    return null
  return `/${slugs.join('/')}`
}

/**
 * Ordered region ids for a region's breadcrumb trail (root → self). The nested-docs plugin
 * stores self as the last breadcrumb, so the mapped chain is already terminal-inclusive.
 * With no resolvable ids — a root, a not-yet-populated create, corrupt breadcrumbs — it
 * collapses to `[id]`, and the region's own globally-unique slug still resolves.
 */
function breadcrumbChainIds(region: RegionRow, id: number): number[] {
  const crumbs = region.breadcrumbs
  if (!Array.isArray(crumbs)) return [id]
  const ids = crumbs
    .map((crumb) => relationId(crumb?.doc))
    .filter((crumbId): crumbId is number => crumbId !== null)
  return ids.length > 0 ? ids : [id]
}

async function loadRegionTree(req: PayloadRequest): Promise<RegionTree> {
  const { docs } = await req.payload.find({
    collection: 'regions',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    // Excluding every other field also skips its afterRead hooks — this resolver's own
    // `webPath`/`webUrl` among them — so this query cannot recurse back into the resolver
    // (`stripUnselectedFields` returns an unselected field before its hook runs). Anything
    // added here must be checked against that; `level` is a hook-less column.
    select: { slug: true, breadcrumbs: true, level: true },
    // ⚠ Trusted: the client asked for one document's `webPath`, and this
    // table scan is ours, so the unbounded-read refusal is not theirs to
    // meet (#889).
    req: asTrustedReq(req),
  })
  const rows = docs as RegionRow[]

  // Two passes: collect every slug first — a region's chain references ancestor
  // ids that may sort after it in `rows` — then resolve each chain to a path.
  const slugById = new Map<number, string>()
  const levelById = new Map<number, Region['level']>()
  for (const row of rows) {
    if (typeof row.slug === 'string' && row.slug) slugById.set(row.id, row.slug)
    if (row.level) levelById.set(row.id, row.level)
  }

  const pathById = new Map<number, string>()
  const chainById = new Map<number, number[]>()
  for (const row of rows) {
    const chain = breadcrumbChainIds(row, row.id)
    chainById.set(row.id, chain)
    const path = buildRegionPath(chain.map((crumbId) => slugById.get(crumbId)))
    if (path !== null) pathById.set(row.id, path)
  }
  return { pathById, chainById, levelById }
}

/**
 * The managers listed on each region itself, not inherited — memoized per
 * request. ⚠ Its own query, not part of {@link getRegionTree}: `managers` is a
 * `hasMany` relationship read through the rels table, and every `webPath` read
 * pays for the tree.
 */
export function getRegionManagers(req: PayloadRequest): Promise<Map<number, number[]>> {
  return memoizeOnRequest(req, 'atlas:regionManagers', async () => {
    const { docs } = await req.payload.find({
      collection: 'regions',
      depth: 0,
      pagination: false,
      overrideAccess: true,
      select: { managers: true },
      req: asTrustedReq(req),
    })
    return new Map(
      docs.map((doc) => [
        doc.id,
        (doc.managers ?? []).map(relationId).filter((id): id is number => id !== null),
      ]),
    )
  })
}

/**
 * Resolve the region tree for the current request in a single `regions` query.
 * Memoized per request, so a bulk read (the geojson feed) pays for exactly one.
 *
 * `memoizeOnRequest` stores the **promise**, not the resolved value — a bulk
 * read issues every document's afterRead concurrently, and a resolved-value
 * cache stampedes under that (each caller clears the "not cached yet" check
 * before the first load settles). It also evicts a failed load so a later read
 * in the same request can retry.
 */
export function getRegionTree(req: PayloadRequest): Promise<RegionTree> {
  return memoizeOnRequest(req, TREE_MEMO_KEY, () => loadRegionTree(req))
}

/**
 * {@link getRegionTree} with every region's name in the request's locale. ⚠ Its own query, as
 * the managers are: `name` is localized, so reading it joins every locale's row, which no
 * `webPath` read should pay for. Memoized per locale, because `context` travels with a
 * `localeIsolatedReq` copy while the names do not.
 */
export async function getNamedRegionTree(req: PayloadRequest): Promise<NamedRegionTree> {
  const [tree, nameById] = await Promise.all([
    getRegionTree(req),
    memoizeOnRequest(req, `atlas:regionNames:${req.locale ?? ''}`, async () => {
      const { docs } = await req.payload.find({
        collection: 'regions',
        depth: 0,
        pagination: false,
        overrideAccess: true,
        select: { name: true },
        req: asTrustedReq(req),
      })
      const names = new Map<number, string>()
      for (const { id, name } of docs) if (typeof name === 'string' && name) names.set(id, name)
      return names
    }),
  ])
  return { ...tree, nameById }
}

/**
 * Every region's canonical web path, keyed by region id — the long-standing
 * entry point, now a thin projection of {@link getRegionTree} so a `webPath`
 * read still costs exactly one query and never touches canonical ownership.
 */
export async function getRegionWebPaths(req: PayloadRequest): Promise<Map<number, string>> {
  return (await getRegionTree(req)).pathById
}

/**
 * A region and every region beneath it, as ids: its own first, then descendants at any depth.
 *
 * The tree is denormalized as ancestor *chains*, so "descendants of R" is every region whose
 * chain contains R, read off the map already loaded — one `region: { in: [...] }` predicate,
 * not a recursive walk. A city's page needs it: events attach to a city **or** to a venue
 * under it, so `region: { equals: cityId }` alone hides every class at a shared venue.
 *
 * Pure, and separate from the loader, so the containment rule is unit-testable without a
 * database. `regionId` is hoisted to the front of the map's order, so a caller applying a
 * limit keeps the region's own events first.
 */
export function descendantRegionIds(chainById: Map<number, number[]>, regionId: number): number[] {
  const ids = [regionId]
  for (const [candidateId, chain] of chainById) {
    if (candidateId !== regionId && chain.includes(regionId)) ids.push(candidateId)
  }
  return ids
}
