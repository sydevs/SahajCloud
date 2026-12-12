/**
 * Canonical-ownership vocabulary for the Sahaj Atlas white-label program (#633).
 *
 * A client may own the canonical URLs for its `region` — the page a seeker
 * should land on for events in that region (`canonical.owned`, set by the
 * Install tab's claim). The page is the service's primary page (`site`); the
 * host, mount and routing a URL is built from are filled in by the verification
 * job from what it observed on the live page.
 *
 * Shared by the `Clients` field definitions, the observed-mount metadata
 * (`./embedMetadata`), the verification state (`./verification`), and the
 * OpenAPI schemas (which source the `routing` enum from here so it can't drift
 * from the handler).
 */

// Deep import, not the `@/plugins/usage` barrel, and load-bearing: this module is
// reached from the Install tab (a client component), and the barrel re-exports
// the pg-pool seam — which drags `pg` into the browser bundle and fails the
// Next.js build. `originEnforcement` is pure and type-only at its edges.
// See the barrel note in `src/AGENTS.md`.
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

/** Admin select options for a routing field. */
export const ROUTING_MODE_OPTIONS = ROUTING_MODES.map((value) => ({
  label: value === 'query' ? 'Query parameter' : 'Path segment',
  value,
}))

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
 * Delegates the parsing to `normalizeHost`, the origin-enforcement helper that
 * already reduces exactly these shapes to a bare host, rather than keeping a
 * second URL-normalizer that could drift from it. One thing it does that we
 * must not inherit: it *preserves* a `*.` wildcard label, because allowlist
 * patterns are allowed to be wildcards while a canonical domain names one
 * page's host. {@link CANONICAL_DOMAIN_PATTERN} rejects those for free — `*`
 * is not in its character class.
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
