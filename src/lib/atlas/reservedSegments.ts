/**
 * The route words no region slug may take. Three owners read it — the route
 * parser (`src/endpoints/atlas/seo/atlasRoute.ts`), the Regions slug check and
 * the event importer's slug allocator — so it lives here.
 */

/** The reserved word that names a document, the world list, rather than being dropped. */
export const WORLD_SEGMENT = 'world'

/**
 * Words that never name a region, dropped wherever they appear — except `world`.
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
 * ⚠ **`world` is reserved for the opposite reason**: it is not dropped but named.
 * `/world` is the world list, which a host whose home view is elsewhere moves there
 * (#1384), so `parseAtlasRoute` answers it as the world root rather than as an
 * empty route.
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
  WORLD_SEGMENT,
])
