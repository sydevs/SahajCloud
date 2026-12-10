import type { RoutingMode } from '@/lib/clients/canonical'
import { isValidCanonicalDomain } from '@/lib/clients/canonical'

import { WORLD_SEGMENT } from './reservedSegments'

/**
 * The canonical Atlas URL builder — two shapes, no hash.
 *
 * ```
 * path :  {origin}{mount}{webPath}
 *         https://wemeditate.com/map/nl/amsterdam/1204
 *
 * query:  {origin}{mount}{?|&}atlas={webPath}
 *         https://sahajayoga.nl/locatelessons/?atlas=/nl/amsterdam/1204
 *         https://host.example/?p=42&atlas=/nl/amsterdam/1204
 * ```
 *
 * Pure and env-free so the contract can be pinned by `atlas-url-contract.json`,
 * the fixture SahajCloud, SahajAtlasWeb and SahajAtlasWordpress all assert
 * against — three repos reading and writing the same URL is exactly the kind of
 * agreement that rots silently.
 */

/**
 * Where a canonical URL is rooted: the origin of the page the widget is
 * embedded on, the path of that page, and how the widget expresses its state.
 *
 * Named for the role rather than the source, because two unrelated things fill
 * it — a client that owns its region (`origin` built from `canonical.domain`)
 * and the We Meditate fallback (`origin` from `WEMEDITATE_WEB_URL`).
 */
export interface CanonicalTarget {
  /** Scheme + host — e.g. `https://sahajayoga.nl`. A trailing slash is trimmed. */
  origin: string
  /** The page the widget is mounted on. May carry a query string. */
  mount: string
  routing: RoutingMode
  /**
   * The webPath the host's page opens on — the script's `atlas` default, else
   * the client's home region (URL contract v3). That route's URL is the mount
   * page itself, and the world list moves to {@link WORLD_ROUTE}. Ignored when
   * it is not an emittable path.
   */
  landing?: string | null
}

/** The query parameter the widget reads its state from in `query` routing. */
export const ATLAS_QUERY_PARAM = 'atlas'

/** Where the world list lives for a host that has a landing route. */
export const WORLD_ROUTE = `/${WORLD_SEGMENT}`

/**
 * A verified host + mount + routing, as a {@link CanonicalTarget}, or `null`
 * when the host is not one we are willing to publish.
 *
 * Named for the role rather than the caller: the resolver fills it from an
 * owner, and the SEO checks from `canonical.verification.verified`, and both
 * must produce the same URL.
 *
 * The scheme is stated here, not carried: a canonical URL a crawler should
 * follow is https, so it is ours to state rather than an operator's to mistype.
 *
 * **The bare-host check is enforced here rather than assumed.** It is declared
 * by `CANONICAL_DOMAIN_PATTERN` and validated by the `canonical.verification`
 * JSON schema on `payload.update` — but the VerifyEmbeds job persists that
 * column with a raw `pool.query` (to avoid a lock it would otherwise take on
 * the row it is serving), so the schema never runs on the job's write. And
 * `splitMountKey` records `url.host`, which keeps a port.
 *
 * A mount of `https://example.org:8080/` therefore stores `example.org:8080` —
 * past the origin check, which compares port-stripped hostnames — and would
 * interpolate into a public canonical naming a port nobody chose. Refusing it
 * here means such a client owns nothing and falls through to the next ancestor,
 * which is the honest answer: we cannot express that page as a canonical host.
 *
 * Deliberately *not* fixed by having `splitMountKey` drop the port: the
 * verifier loads the mount URL itself, so dropping it would verify `:8080` and
 * publish `:443` — a page we never looked at.
 *
 * **`routing` is a separate argument, and required, on purpose** (#644): every
 * caller has to say where its routing verdict came from, and
 * `verification.routingProbe.verdict` is the only thing that answers — never
 * the widget's report about itself.
 */
export function canonicalTargetForHost(
  host: { domain: string; mount?: string | null },
  routing: RoutingMode,
): CanonicalTarget | null {
  if (!isValidCanonicalDomain(host?.domain)) return null
  return {
    origin: `https://${host.domain}`,
    mount: host.mount ?? '/',
    routing,
  }
}

/**
 * A path we are willing to put in a URL: one or more non-empty segments, and
 * no query, fragment or whitespace.
 *
 * Deliberately charset-agnostic rather than pinned to the slug alphabet, which
 * the shared contract's `slugPattern` states instead (`atlas-url-contract.json`).
 *
 * The non-empty-segment requirement is what stops a blank slug anywhere in a
 * region's ancestry emitting `//` inside a canonical URL.
 */
const EMITTABLE_PATH = /^(\/[^/?#\s]+)+$/

/** Trim trailing slashes so joining can't produce `//`. */
function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

/**
 * The fixed part of a canonical URL — everything before the region path.
 *
 * This, rather than the whole URL, is the primitive because `publicUrlFields`
 * composes `webUrl` as `base + encodeURI(webPath)`. Both shapes can express
 * themselves that way because the path is always last: `query`
 * routing simply ends its base at `…?atlas=`. So the collection fields and
 * {@link buildCanonicalUrl} share one definition instead of two that could drift.
 *
 * Returns `null` when the parts cannot make a valid URL — an incomplete owner
 * record or a malformed mount. Never a broken URL, and never a fragment: both
 * refusals live in {@link canonicalMountUrl}, which this builds on, so the two
 * cannot answer differently about the same host and mount.
 */
export function canonicalUrlBase(target: CanonicalTarget): string | null {
  const page = canonicalMountUrl(target)
  if (page === null) return null

  if (target.routing === 'path') {
    // A mount carrying a query string has no room for more path segments —
    // they would land after the `?` and read as part of the query value. That
    // combination is a misconfiguration, not something to paper over.
    if (page.includes('?')) return null
    return trimTrailingSlash(page)
  }

  // `query`: the page is the mount itself, so its trailing slash is preserved —
  // `/locatelessons/` is a different URL from `/locatelessons`, and the mount
  // records which one the embed actually lives on.
  const separator = page.includes('?') ? '&' : '?'
  return `${page}${separator}${ATLAS_QUERY_PARAM}=`
}

/**
 * The URL of the page the widget is mounted on — origin plus mount, and nothing
 * appended. It is the canonical for the atlas **root** (#739), and the prefix
 * every other canonical is built on, which is why {@link canonicalUrlBase}
 * starts here rather than re-deriving it.
 *
 * **Routing mode does not enter into it.** `path` and `query` differ only in
 * how the widget expresses a route *below* the root; with no route to express,
 * both shapes reduce to the same thing — the mount page itself. The parameter
 * says so in its own type.
 *
 * The mount's trailing slash is preserved for the same reason `query` routing
 * preserves it: `/locatelessons/` and `/locatelessons` are different URLs, and
 * the mount records the one the verified embed actually lives on. A mount
 * carrying a query string is kept whole — that query is part of the page's
 * address (`/?p=42`), not a route we are appending to.
 *
 * Returns `null` on anything we would not publish: a host that is not a bare
 * host, or a mount that is not a path. **Never a fragment** — hash routing is
 * gone from the widget with no back-compat, so nothing here may emit `#!`.
 */
export function canonicalMountUrl(target: Omit<CanonicalTarget, 'routing'>): string | null {
  const origin = trimTrailingSlash(target.origin ?? '')
  if (!origin || /[?#\s]/.test(origin)) return null

  // The host is stated once, in `origin`; a mount that isn't a path would join
  // into a URL resolving nowhere. A fragment is refused outright, and so is
  // whitespace — the origin half has always refused both, and a mount is no
  // more able to carry them into a public URL than a host is.
  const mount = target.mount ?? '/'
  if (mount !== '' && !mount.startsWith('/')) return null
  if (/[#\s]/.test(mount)) return null

  return `${origin}${mount === '' ? '/' : mount}`
}

/**
 * Compose a full canonical URL, or `null` when either the target or the path
 * cannot make one.
 *
 * `webPath` is percent-encoded with `encodeURI`: a slug keeps its native
 * letters (`/bg/софия`), which a URL must carry escaped.
 *
 * **Two paths are the mount page rather than `base + path`** (contract v3):
 * the target's `landing` route, and `/` when there is no landing. With a
 * landing, `/` is the world list and lives at {@link WORLD_ROUTE}.
 *
 * Each caller here passes a `landing` it has just computed, so each reaches one
 * branch and could have named it. The rule is stated in full because it is the
 * contract's: SahajAtlasWeb and SahajAtlasWordpress parse these URLs back from
 * the same fixture, and only a `landing` they can read makes it a mount page.
 */
export function buildCanonicalUrl(target: CanonicalTarget, webPath: string): string | null {
  if (typeof webPath !== 'string') return null
  const landing =
    typeof target.landing === 'string' && EMITTABLE_PATH.test(target.landing)
      ? target.landing
      : null

  // The page the host opens on: the landing route, or the world list when there is none.
  if (webPath === (landing ?? '/')) return canonicalMountUrl(target)

  const path = landing !== null && webPath === '/' ? WORLD_ROUTE : webPath
  if (!EMITTABLE_PATH.test(path)) return null
  const base = canonicalUrlBase(target)
  return base === null ? null : `${base}${encodeURI(path)}`
}
