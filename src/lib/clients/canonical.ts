/**
 * Canonical-ownership vocabulary for the Sahaj Atlas white-label program (#633).
 *
 * A client may own the canonical URLs for its `region` — the page a seeker lands
 * on for events there (`canonical.owned`, set by the Install tab's claim). The page
 * is the service's primary page (`site`); the verification job fills in the host,
 * mount and routing a URL is built from, from what it saw on the live page.
 *
 * The `Clients` fields, `./embedMetadata`, `./verification` and the OpenAPI schemas
 * all read from here, so the `routing` enum cannot drift from the handler.
 */

// Deep import, not the `@/plugins/usage` barrel: the barrel re-exports the pg-pool
// seam, which drags `pg` into the browser bundle and fails the Next.js build — and
// the Install tab reaches this module from a client component. `originEnforcement`
// is pure. See the barrel note in `src/AGENTS.md`.
import { z } from 'zod'

import { normalizeHost } from '@/plugins/usage/originEnforcement'

/**
 * How the widget encodes its state into the host page's URL.
 *
 * **There is deliberately no `hash` option.** The widget is dropping hash
 * routing entirely, and a canonical URL that resolves only after client-side
 * JS reads `location.hash` is not a canonical URL a crawler can follow.
 */
export const ROUTING_MODES = ['query', 'path'] as const

export type RoutingMode = (typeof ROUTING_MODES)[number]

/**
 * A bare host: lowercase letters, digits, dots and dashes only — no scheme, no
 * port, no path — the shape of `site.domain`, and of the host every canonical
 * URL names.
 */
export const CANONICAL_DOMAIN_PATTERN = /^[a-z0-9.-]+$/

export function isValidCanonicalDomain(value: string | null | undefined): value is string {
  return typeof value === 'string' && value.length > 0 && CANONICAL_DOMAIN_PATTERN.test(value)
}

/**
 * Normalize a raw host into the `canonical.domain` form, or return `null` when
 * nothing host-like survives. Accepts what the legacy Atlas config stored — a
 * bare host, occasionally with a scheme or a trailing path.
 *
 * Parsing goes through `normalizeHost` rather than a second URL-normalizer that
 * could drift from it. It *preserves* a `*.` wildcard label, since an allowlist
 * pattern may be a wildcard while a canonical domain names one page's host;
 * {@link CANONICAL_DOMAIN_PATTERN} rejects those for free.
 */
export function normalizeCanonicalDomain(raw: string | null | undefined): string | null {
  const host = normalizeHost(raw)
  return host && isValidCanonicalDomain(host) ? host : null
}

/**
 * A path-routed page's `base` as the widget reports it: the prefix its routes sit under,
 * with no trailing slash — so a page at the site root is `''` — and no query or fragment.
 * A script's `base` is the host's own declaration (sydevs/SahajAtlasWeb#667).
 */
export const pageBaseSchema = z
  .string()
  .max(512)
  .regex(/^(\/[^/?#\s]+)*$/)

/** The longest home view read. */
export const MAX_HOME_ROUTE_LENGTH = 512

/** A home view as the widget reports it: a route to at least one place, with no query. */
export const homeRouteSchema = z
  .string()
  .max(MAX_HOME_ROUTE_LENGTH)
  .regex(/^(\/[^/?#\s]+)+$/)

/** {@link pageBaseSchema} as a guard, for a value read back from stored JSON. */
export function isPageBase(value: unknown): value is string {
  return pageBaseSchema.safeParse(value).success
}

/** {@link homeRouteSchema} as a guard, for a value read back from stored JSON. */
export function isHomeRoute(value: unknown): value is string {
  return homeRouteSchema.safeParse(value).success
}
