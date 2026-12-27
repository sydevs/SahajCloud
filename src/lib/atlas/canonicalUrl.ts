import type { RoutingMode } from '@/lib/clients/canonical'
import { isValidCanonicalDomain } from '@/lib/clients/canonical'

import { WORLD_SEGMENT } from './reservedSegments'

/**
 * The canonical Atlas URL builder — two shapes, no hash: `{origin}{mount}{webPath}` for
 * `path`, `{origin}{mount}{?|&}atlas={webPath}` for `query`. Pure and env-free, so the
 * contract is pinned by `atlas-url-contract.json`, the fixture SahajCloud, SahajAtlasWeb and
 * SahajAtlasWordpress all assert against — one URL in three repos rots silently.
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
   * The embed's home view: the webPath its bare page shows — the widget's
   * `home` parameter, else the client's home region (URL contract v3). Its URL
   * is the mount page itself, and the world list moves to {@link WORLD_ROUTE}.
   * Ignored when it is not an emittable path.
   */
  home?: string | null
}

/** The query parameter the widget reads its state from in `query` routing. */
export const ATLAS_QUERY_PARAM = 'atlas'

/** Where the world list lives for a host whose home view is elsewhere. */
export const WORLD_ROUTE = `/${WORLD_SEGMENT}`

/**
 * A verified host + mount + routing, as a {@link CanonicalTarget}, or `null` where the host
 * is not one we are willing to publish. The scheme is stated here, not carried: a canonical
 * a crawler should follow is https, ours to state rather than an operator's to mistype.
 *
 * **The bare-host check is enforced here rather than assumed.** VerifyEmbeds persists
 * `systemMeta.pages` with a raw `pool.query`, dodging a lock on the row it is serving, so that
 * column's JSON schema never runs — and `splitMountKey` keeps `url.host`'s port, so
 * `example.org:8080` clears the port-stripped origin check and would publish a port nobody
 * chose. Not dropped in `splitMountKey` either: that verifies `:8080` and publishes `:443`.
 */
export function canonicalTargetForHost(
  host: { domain: string; mount?: string | null },
  routing: RoutingMode,
): CanonicalTarget | null {
  if (!isValidCanonicalDomain(host?.domain)) return null
  return {
    origin: `https://${host.domain}`,
    mount: host.mount ?? '/',
    // Separate and required, on purpose (#644): every caller has to say where its routing
    // verdict came from, and `verification.routingProbe.verdict` is the only thing that
    // answers — never the widget's report about itself.
    routing,
  }
}

/**
 * A path we are willing to put in a URL. Charset-agnostic on purpose: the shared contract's
 * `slugPattern` pins the alphabet instead (`atlas-url-contract.json`). The non-empty-segment
 * requirement is what stops a blank slug anywhere in a region's ancestry emitting `//`
 * inside a canonical URL.
 */
const EMITTABLE_PATH = /^(\/[^/?#\s]+)+$/

/** Trim trailing slashes so joining can't produce `//`. */
function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

/**
 * The fixed part of a canonical URL — everything before the region path. Both shapes can
 * express themselves that way because the path is always last: `query` routing ends its base
 * at `…?atlas=`. Every refusal lives in {@link canonicalMountUrl}, which this builds on, so
 * the two cannot answer differently about the same host and mount.
 */
function canonicalUrlBase(target: CanonicalTarget): string | null {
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
 * The URL of the page the widget is mounted on — origin plus mount, nothing appended. It is
 * the canonical for the atlas **root** (#739) and the prefix every other canonical is built
 * on, which is why `canonicalUrlBase` starts here rather than re-deriving it. Routing mode
 * does not enter into it: the two shapes differ only below the root, as the parameter type says.
 *
 * The mount's trailing slash is preserved — `/locatelessons/` and `/locatelessons` are
 * different URLs, and the mount records the one the verified embed lives on. A mount with a
 * query string is kept whole: that query is part of the page's address (`/?p=42`), not a
 * route. **Never a fragment** — hash routing is gone from the widget, so nothing emits `#!`.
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
 * the target's `home` view, and `/` when there is no home. With a home, `/`
 * is the world list and lives at {@link WORLD_ROUTE}.
 */
export function buildCanonicalUrl(target: CanonicalTarget, webPath: string): string | null {
  if (typeof webPath !== 'string') return null
  const home =
    typeof target.home === 'string' && EMITTABLE_PATH.test(target.home) ? target.home : null

  // The bare page shows the home view, or the world list when there is none.
  if (webPath === (home ?? '/')) return canonicalMountUrl(target)

  const path = home !== null && webPath === '/' ? WORLD_ROUTE : webPath
  if (!EMITTABLE_PATH.test(path)) return null
  const base = canonicalUrlBase(target)
  return base === null ? null : `${base}${encodeURI(path)}`
}
