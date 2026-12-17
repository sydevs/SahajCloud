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
 * ⚠ **`world` is reserved for the opposite reason**: it is named, not dropped. `/world`
 * is the world list, which a host whose home view is elsewhere moves there (#1384), so
 * `parseAtlasRoute` answers it as the world root rather than as an empty route.
 *
 * The same set as `RESERVED_SLUGS` in the widget, matched case-insensitively. A region slug
 * can never silently shadow one of these, on either side.
 */
export const RESERVED_SEGMENTS: ReadonlySet<string> = new Set([
  // The widget's own routed views, `preview` being its live-preview boot route. Each is a
  // *view of* the entity beside it, so dropping it leaves the entity the page is about
  // (`/gb/london/1204/register` → event 1204). `week` is the calendar's second view, so
  // `/calendar/week` is the root exactly as `/calendar` is (sydevs/SahajAtlasWeb#576).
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
  // Legacy Atlas URL prefixes that carry no view of their own, so dropping them resolves an
  // old inbound link to the same document its modern route does.
  'events',
  'areas',
  'regions',
  'venues',
  WORLD_SEGMENT,
])
