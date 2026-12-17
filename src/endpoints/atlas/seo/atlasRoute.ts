/**
 * Resolve an atlas route — the `?atlas=/gb/london` string a host page holds — to the region or
 * event it names.
 *
 * This is the **same rule the widget applies to the same string** (`resolveStack` in
 * sydevs/SahajAtlasWeb `src/lib/shape/path.ts`): a terminal segment of all digits is an event id,
 * anything else is a region slug, and view segments never name a region. A host rendering
 * `?atlas=/507/register` server-side and a widget upgrading over it must agree on what the route
 * is *of*, or the page's canonical describes a different document than its body.
 *
 * Pure and env-free: the endpoint does the reads, this decides what to read.
 */

import { RESERVED_SEGMENTS, WORLD_SEGMENT } from '@/lib/atlas/reservedSegments'

/**
 * Longest route we will parse. A public endpoint reading a caller-supplied
 * string needs a ceiling, and this one is far above any real route: the deepest
 * region chain is four levels (country → region → city → venue) plus an event
 * id, and the longest slug in the tree is well under 100 characters.
 */
export const MAX_ATLAS_ROUTE_LENGTH = 512

/** Ceiling on segment count, for the same reason. Real routes use at most five. */
const MAX_ATLAS_ROUTE_SEGMENTS = 12

/** Largest event id we will accept — Postgres `int4`, which is the column type. */
const MAX_EVENT_ID = 2147483647

/**
 * What a route names. A discriminated union rather than two nullable keys, so the endpoint's read
 * paths narrow exhaustively and a region can never be handed an event's lookup.
 *
 * `root` is the atlas landing page — `/`, or a bare view route (`/search`, `/calendar`), which is
 * a view *of* the root (#739). It carries no key: its copy is seeded on `sy-atlas-translations`.
 *
 * **The region and event variants are keyed by the terminal segment alone**, the widget's own
 * rule (`resolvePath`): a region slug is globally unique and an event id needs no ancestry. The
 * ancestry before it is the part of a URL that goes stale — a region moved, a country re-slugged
 * (#556) — so an old link still resolves, and the answer's `route` names where to redirect.
 */
export type AtlasRouteTarget =
  | {
      kind: 'root'
      /** `/world`: the world list, which a client with a home region answers apart from `/` (#1384). */
      world?: boolean
    }
  | { kind: 'region'; slug: string }
  | { kind: 'event'; id: number }

/**
 * Decode one segment and compose it to NFC, tolerating a malformed `%` escape.
 *
 * `ä` has two spellings — one code point, or `a` plus a combining mark — so a route and a slug can
 * compare unequal while looking identical, and a percent-encoded combining mark is ASCII until it
 * is decoded. `slugField` composes what it stores, and the widget and We Meditate compose too.
 */
function safeDecode(segment: string): string {
  let decoded: string
  try {
    decoded = decodeURIComponent(segment)
  } catch {
    decoded = segment
  }
  return decoded.normalize('NFC')
}

/**
 * What a route names — a region, an event, or the atlas root — or `null` when the string is not a
 * route at all.
 *
 * **"Names nothing" and "is not a route" are different answers** (#739). A route reducing to no
 * segments is the root: `/`, and every bare view route (`/search`, `/calendar`, `/filters`,
 * `/online`, `/share`), since a view of the root is still the root — the routes most hosts mount.
 *
 * `null` stays reserved for a string we refuse to read: over {@link MAX_ATLAS_ROUTE_LENGTH},
 * carrying a query, fragment or whitespace, or over the segment cap. Collapsing those into the
 * root would answer a malformed URL with a real page, so they stay a 404.
 */
export function parseAtlasRoute(route: string): AtlasRouteTarget | null {
  if (typeof route !== 'string' || route.length > MAX_ATLAS_ROUTE_LENGTH) return null
  // A query or fragment is the host page's own, not part of the atlas route — a
  // route carrying one is a caller that spliced its page URL in by mistake.
  // Refuse rather than guess which half was meant.
  if (/[?#\s]/.test(route)) return null

  const raw = route.split('/').filter(Boolean).map(safeDecode)
  // The cap is measured **before** reserved words are dropped, so a route of
  // twenty `/search` segments stays unparseable rather than reducing to the
  // root. "Names nothing" and "is not a route" must not collapse into one
  // answer, and a caller sending us nonsense has not named a landing page.
  if (raw.length > MAX_ATLAS_ROUTE_SEGMENTS) return null

  const segments = raw.filter((segment) => !RESERVED_SEGMENTS.has(segment.toLowerCase()))
  // Nothing left is the atlas root: `/` itself, and every bare view route.
  if (segments.length === 0) {
    return raw.some((segment) => segment.toLowerCase() === WORLD_SEGMENT)
      ? { kind: 'root', world: true }
      : { kind: 'root' }
  }

  const terminal = segments[segments.length - 1]
  if (/^\d+$/.test(terminal)) {
    const id = Number(terminal)
    return id > 0 && id <= MAX_EVENT_ID ? { kind: 'event', id } : null
  }

  // Region slugs are globally unique (`slugField` makes the column unique and indexed, and the
  // Atlas importer disambiguates colliding names — Georgia the country vs. the US state), so the
  // terminal segment is the whole key and the segments before it are ancestry we deliberately
  // ignore. See {@link AtlasRouteTarget}.
  return { kind: 'region', slug: terminal }
}
