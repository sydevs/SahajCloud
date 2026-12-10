/**
 * Resolve an atlas route — the `?atlas=/gb/london` string a host page holds —
 * to the region or event it names.
 *
 * This is the **same rule the widget applies to the same string**
 * (`resolveStack` in sydevs/SahajAtlasWeb `src/lib/shape/path.ts`): a terminal
 * segment of all digits is an event id, anything else is a region slug, and the
 * widget's own view segments never name a region. Keeping the rule identical is
 * the point of serving this as data — a host that renders `?atlas=/507/register`
 * server-side and a widget that upgrades over it must agree on what that route
 * is *of*, or the page's canonical describes a different document than its body.
 *
 * Pure and env-free: the endpoint does the reads, this decides what to read.
 */

/**
 * Words that never name a region, dropped wherever they appear.
 *
 * `search` / `calendar` / `week` / `filters` / `register` / `share` / `online` /
 * `add` / `correct` are the widget's own routed views, and `preview` is its
 * live-preview boot route: each is a *view of* the entity beside it, so dropping it
 * leaves the entity the page is actually about (`/gb/london/1204/register` → event
 * 1204, `/gb/london/add` → london, `/gb/london/1204/correct` → event 1204). `week` is
 * the calendar's second view, so `/calendar/week` is the root exactly as `/calendar`
 * is (sydevs/SahajAtlasWeb#576). `events` /
 * `areas` / `regions` / `venues` are legacy Atlas URL prefixes that carry no
 * view of their own, so dropping them makes an old inbound link resolve to the
 * same document its modern route does.
 *
 * The same set as `RESERVED_SLUGS` in the widget, matched case-insensitively.
 * A region slug can never silently shadow one of these — that is the guarantee
 * the list exists for, on both sides.
 */
export const RESERVED_SEGMENTS: ReadonlySet<string> = new Set([
  'search',
  'calendar',
  'week',
  'filters',
  'register',
  'share',
  'online',
  'add',
  'correct',
  'preview',
  'events',
  'areas',
  'regions',
  'venues',
  // ⚠ Reserved for the opposite reason to the rest: it is not dropped, it is
  // named. `/world` is the world list, which a host with a landing route moves
  // there (#1384), so `parseAtlasRoute` answers it as the world root rather than
  // as an empty route. A region slug still cannot take it.
  'world',
])

/** The one reserved word that names a document rather than being dropped. */
const WORLD_SEGMENT = 'world'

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
 * What a route names. A discriminated union rather than a struct with two
 * nullable keys, so the endpoint's read paths narrow exhaustively and a
 * region can never be handed an event's lookup.
 *
 * `root` is the atlas landing page — an empty route (`/`) or a bare view route
 * (`/search`, `/calendar`), which is a view *of* the root and so resolves to
 * the same document (#739); `world` marks the route that names the world list
 * (`/world`, #1384), which a client with a home region answers differently from `/`. It carries no key because there is nothing to look
 * up: its copy is seeded, on `sy-atlas-translations`.
 *
 * **The region and event variants are keyed by the terminal segment alone**, which is the
 * widget's own rule (`resolvePath`): a region slug is globally unique, and an
 * event id needs no ancestry. Everything before the terminal segment is
 * *ancestry*, and ancestry is exactly the part of a URL that goes stale — a
 * region moved in the tree, or a country re-slugged to its ISO code (#556).
 * Ignoring it means an old inbound link still resolves, and the `route` and
 * `canonical` in the answer tell the host the URL it should redirect to.
 * Refusing it would 404 every link into a restructured subtree instead.
 */
export type AtlasRouteTarget =
  | { kind: 'root'; world?: boolean }
  | { kind: 'region'; slug: string }
  | { kind: 'event'; id: number }

/**
 * Decode one segment and compose it to NFC, tolerating a malformed `%` escape.
 *
 * A slug keeps its native letters, and `ä` has two spellings — one code point,
 * or `a` plus a combining mark — so a route and a slug can look identical and
 * compare unequal. Composing here, after the decode, is what makes the inbound
 * route comparable: a percent-encoded combining mark is ASCII until it is
 * decoded. `slugField` composes what it stores, so the lookup side needs
 * nothing. The widget and We Meditate compose too, and a parser that did not
 * would refuse an address those two resolve.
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
 * What a route names — a region, an event, or the atlas root — or `null` when
 * the string is not a route at all.
 *
 * **"Names nothing" and "is not a route" are different answers** (#739). A
 * route that reduces to no segments is the root: `/`, and every bare view route
 * (`/search`, `/calendar`, `/filters`, `/online`, `/share`), since a view of
 * the root is still the root. Those are the routes most hosts mount, so they
 * are the ones that most need metadata of their own.
 *
 * `null` stays reserved for a string we refuse to read: over
 * {@link MAX_ATLAS_ROUTE_LENGTH}, carrying a query, fragment or whitespace, or
 * over the segment cap. Those remain a 404 — collapsing them into the root
 * would answer a malformed URL with a real page.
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

  // Region slugs are globally unique (`slugField` makes the column unique and
  // indexed, and the Atlas importer disambiguates the handful of colliding
  // names — Georgia the country vs. the US state). So the terminal segment is
  // the whole key, and the segments before it are ancestry we deliberately
  // ignore. See {@link AtlasRouteTarget}.
  return { kind: 'region', slug: terminal }
}
