/**
 * A service's map pages beyond the one it was set up with (sydevs/SahajAtlasWeb#667).
 *
 * The setup page (`site.page`, in `Clients.language`) is the one the install checks load and the
 * region is owned through. Every other page is found, never configured: the widget reports each
 * page it runs on with its language, the VerifyEmbeds job loads each such page and records what
 * the page's own marker attests (`canonical.pages`), and the one that counts for a language is the
 * maintainer's pick (`site.languagePages`) while it is verified. Every language is treated alike,
 * the setup page's own included: there, an unpicked or unverified choice leaves the setup page
 * counting, and elsewhere the first page verified in the language.
 *
 * Pure, and free of server imports: the Install tab shows the same answer the resolvers use.
 */
import type { RoutingMode } from '@/lib/clients/canonical'
import { isHomeRoute, isValidCanonicalDomain, ROUTING_MODES } from '@/lib/clients/canonical'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { SiteFields } from '@/lib/clients/site'
import { normalizeMountPath, reportedMountsFor, siteHosts } from '@/lib/clients/site'
import type { VerificationResult } from '@/lib/clients/verification'
import { CANONICAL_FAILURE_LIMIT, splitMountKey } from '@/lib/clients/verification'
import { localeForLanguage } from '@/lib/locales'
import type { ClientLanguagePageChoices, ClientLanguagePages } from '@/payload-types'
import { normalizeHost } from '@/plugins/usage/originEnforcement'

/** One stored page, as `canonical.pages` holds it. */
export type LanguagePage = ClientLanguagePages[string]

/** A page a canonical URL can be composed on. `home` is the page's own, before any default. */
export interface PageAddress {
  /** The `origin + pathname` key the page is stored and reported under. */
  key: string
  domain: string
  /** The page's path: its `base` when it path-routes. */
  mount: string
  routing: RoutingMode
  home: string | null
  verifiedAt: string
}

/**
 * At most this many pages in other languages are checked per service and pass — each costs a
 * browser render, two more when it path-routes. A site has one page per language it publishes in;
 * the bound only stops a site reporting dozens of pages from spending a night's renders.
 */
export const MAX_LANGUAGE_PAGE_CANDIDATES = 8

/** Where a stored page would be published, or `null` while it cannot be. */
function addressOf(
  key: string,
  page: LanguagePage | undefined,
  hosts: string[],
): PageAddress | null {
  if (!page?.verifiedAt || typeof page.locale !== 'string') return null
  const parts = splitMountKey(key)
  const domain = normalizeHost(parts?.domain)
  if (!parts || !domain || !isValidCanonicalDomain(domain) || !hosts.includes(domain)) return null
  return {
    key,
    domain,
    mount: parts.mount,
    routing: page.routing && ROUTING_MODES.includes(page.routing) ? page.routing : 'query',
    home: isHomeRoute(page.home) ? page.home : null,
    verifiedAt: page.verifiedAt,
  }
}

/** Every verified page beside the setup page, grouped by locale code. */
export function verifiedLanguagePages(args: {
  pages: ClientLanguagePages | null | undefined
  site: SiteFields | null | undefined
}): Map<string, PageAddress[]> {
  const hosts = siteHosts(args.site?.domain)
  const byLanguage = new Map<string, PageAddress[]>()
  for (const [key, page] of Object.entries(args.pages ?? {})) {
    const address = addressOf(key, page, hosts)
    if (!address) continue
    byLanguage.set(page.locale!, [...(byLanguage.get(page.locale!) ?? []), address])
  }
  return byLanguage
}

/**
 * The page that counts for each language, keyed by locale code, where it is not the setup page.
 *
 * Only a verified page on the service's own domain counts. The maintainer's pick wins while it is
 * still verified. Otherwise the setup page counts for its own language, so that language has an
 * entry only for a pick, and any other language takes the page verified first — so a second page
 * added later, such as one city's, never displaces the main one by itself.
 */
export function countingLanguagePages(args: {
  pages: ClientLanguagePages | null | undefined
  choices: ClientLanguagePageChoices | null | undefined
  site: SiteFields | null | undefined
  primaryLanguage: string | null | undefined
}): Map<string, PageAddress> {
  const primary = localeForLanguage(args.primaryLanguage)
  const counting = new Map<string, PageAddress>()
  for (const [language, list] of verifiedLanguagePages(args)) {
    const chosen = args.choices?.[language]
    const picked =
      chosen &&
      list.find((address) => normalizeMountPath(address.mount) === normalizeMountPath(chosen))
    if (language === primary) {
      if (picked) counting.set(language, picked)
      continue
    }
    const pick =
      picked ||
      [...list].sort(
        (a, b) => a.verifiedAt.localeCompare(b.verifiedAt) || a.key.localeCompare(b.key),
      )[0]
    counting.set(language, pick)
  }
  return counting
}

/**
 * The reported pages worth loading: on the service's domain, not the setup page, and reporting a
 * language. Newest report first, so a page still live is checked before one last seen months ago.
 */
export function languagePageCandidates(args: {
  embedMetadata: EmbedMetadata | null | undefined
  site: SiteFields | null | undefined
}): string[] {
  const { embedMetadata, site } = args
  if (!embedMetadata || !site?.domain) return []
  const hosts = siteHosts(site.domain)
  const primary = site.page ? normalizeMountPath(site.page) : null

  return Object.entries(embedMetadata)
    .filter(([key, record]) => {
      const parts = splitMountKey(key)
      if (!parts || !hosts.includes(normalizeHost(parts.domain) ?? '')) return false
      if (normalizeMountPath(parts.mount) === primary) return false
      return typeof record.locale === 'string'
    })
    .sort(([, a], [, b]) => b.lastSeen.localeCompare(a.lastSeen))
    .slice(0, MAX_LANGUAGE_PAGE_CANDIDATES)
    .map(([key]) => key)
}

/** What one pass learned about one candidate page. */
export interface LanguagePageCheck {
  key: string
  result: VerificationResult
  /** Whether the host serves the page's subtree: asked only of a page that path-routes, and `undefined` when the probe could not tell. */
  pathServed?: boolean
}

/**
 * Fold one pass over a service's candidate pages into the stored list.
 *
 * - **verified** — stored from what the page's marker attests, never from its report. A page
 *   whose marker names no language (a widget older than #667) cannot be placed, and is dropped. `verifiedAt` is kept across passes, since the first page
 *   verified in a language is the one that counts until the maintainer picks.
 * - **failed** — counted; at {@link CANONICAL_FAILURE_LIMIT} the page stops counting.
 * - **inconclusive** — nothing changes.
 *
 * A page that is no longer a candidate is dropped, so the list follows what the site reports.
 */
export function nextLanguagePages(args: {
  current: ClientLanguagePages | null | undefined
  checks: LanguagePageCheck[]
  now: Date
}): ClientLanguagePages {
  const { current, checks, now } = args
  const at = now.toISOString()
  const next: ClientLanguagePages = {}

  for (const { key, result, pathServed } of checks) {
    const previous = current?.[key]

    if (result.status === 'inconclusive') {
      if (previous) next[key] = previous
      continue
    }

    if (result.status === 'failed') {
      if (!previous) continue
      const failureCount = (previous.failureCount ?? 0) + 1
      next[key] = {
        ...previous,
        checkedAt: at,
        failureCount,
        ...(failureCount >= CANONICAL_FAILURE_LIMIT && { verifiedAt: null }),
      }
      continue
    }

    const { locale, base, home } = result.embed
    if (typeof locale !== 'string') continue
    next[key] = {
      locale,
      // An unanswered probe keeps the shape the page already had, as the primary page's ladder does.
      routing:
        typeof base !== 'string'
          ? 'query'
          : pathServed === undefined
            ? (previous?.routing ?? 'query')
            : pathServed
              ? 'path'
              : 'query',
      base: base ?? null,
      home: home ?? null,
      verifiedAt: previous?.verifiedAt && previous.locale === locale ? previous.verifiedAt : at,
      checkedAt: at,
      failureCount: 0,
    }
  }
  return next
}

/** The home view a reported page's script names, for a page not verified as anything. */
export function reportedHome(
  embedMetadata: EmbedMetadata | null | undefined,
  site: SiteFields | null | undefined,
  page: string,
): string | null | undefined {
  const [newest] = reportedMountsFor(embedMetadata, { ...site, page })
  if (!newest) return undefined
  return isHomeRoute(newest.record.home) ? newest.record.home : null
}
