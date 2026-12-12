/**
 * A service's map pages beyond the one it was set up with (sydevs/SahajAtlasWeb#667).
 *
 * The setup page (`site.page`, in `Clients.language`) is the one the install checks load and the
 * region is owned through. Every other page is found, never configured: the widget reports each
 * page it runs on with its language, the VerifyEmbeds job loads each such page and records what
 * the page's own marker attests (`canonical.pages`), and the one that counts for a language is the
 * maintainer's pick (`site.languagePages`) while it is verified, else the first page verified in
 * it. Every language lists its pages alike, the setup page's own included, but there the choice
 * is the setup page itself: picking another page in that language moves `site.page` to it.
 *
 * Pure, and free of server imports: the Install tab shows the same answer the resolvers use.
 */
import type { RoutingMode } from '@/lib/clients/canonical'
import { isHomeRoute, isValidCanonicalDomain, ROUTING_MODES } from '@/lib/clients/canonical'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { SiteFields } from '@/lib/clients/site'
import { isPrimaryPage, reportedMountsFor, sameMount, siteHosts } from '@/lib/clients/site'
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
 * At most this many pages beside the setup page are checked per service and pass — each costs a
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

/** The page a language has settled on, and the page that counts for it until one is confirmed. */
export interface LanguagePageChoice {
  /** The selected page's path: the maintainer's pick, else the page counting below. */
  mount: string
  /** The page that counts — the pick once a check has placed it, else the page verified first. */
  counting: PageAddress | null
}

/**
 * The page chosen for each language other than the setup page's, keyed by locale code — the one
 * rule, read by the resolvers and the Install tab alike.
 *
 * The maintainer's pick is stored as made, so it may name a page no check has placed yet, and
 * `mount` is the page the tab shows selected either way. Only a verified page on the service's
 * own domain can `counting`: the pick while a check has placed it, and otherwise the page
 * verified first in that language — so a second page added later, such as one city's, never
 * displaces the main one by itself. The setup page's own language has no entry: the setup page
 * is its choice.
 */
export function chosenLanguagePages(args: {
  pages: ClientLanguagePages | null | undefined
  choices: ClientLanguagePageChoices | null | undefined
  site: SiteFields | null | undefined
  primaryLanguage: string | null | undefined
}): Map<string, LanguagePageChoice> {
  const hosts = siteHosts(args.site?.domain)
  const primary = localeForLanguage(args.primaryLanguage)

  const verified = new Map<string, PageAddress[]>()
  for (const [key, page] of Object.entries(args.pages ?? {})) {
    const address = addressOf(key, page, hosts)
    if (!address || page.locale === primary) continue
    verified.set(page.locale!, [...(verified.get(page.locale!) ?? []), address])
  }

  const chosen = new Map<string, LanguagePageChoice>()
  for (const language of new Set([...verified.keys(), ...Object.keys(args.choices ?? {})])) {
    if (language === primary) continue
    const pick = args.choices?.[language]
    const list = verified.get(language) ?? []
    const counting =
      (pick && list.find((address) => sameMount(address.mount, pick))) ||
      [...list].sort(
        (a, b) => a.verifiedAt.localeCompare(b.verifiedAt) || a.key.localeCompare(b.key),
      )[0] ||
      null
    const mount = pick ?? counting?.mount
    if (mount == null) continue
    chosen.set(language, { mount, counting })
  }
  return chosen
}

/** Only the pages that count: {@link chosenLanguagePages}, confirmed by a check. */
export function countingLanguagePages(args: {
  pages: ClientLanguagePages | null | undefined
  choices: ClientLanguagePageChoices | null | undefined
  site: SiteFields | null | undefined
  primaryLanguage: string | null | undefined
}): Map<string, PageAddress> {
  return new Map(
    [...chosenLanguagePages(args)].flatMap(([language, choice]) =>
      choice.counting ? [[language, choice.counting] as const] : [],
    ),
  )
}

/**
 * The reported pages worth loading: on the service's domain, not the setup page, and reporting a
 * language.
 *
 * ⚠ **The page a language rests on is checked first, and the languages then take turns.**
 * {@link nextLanguagePages} keeps only the keys a pass checked, so a page crowded out of the
 * window loses its stored record — and its language loses the canonical and the alternate built
 * on it. Report order alone let one busy language spend the whole window on its own pages.
 *
 * shortcut: a site reporting pages in more than {@link MAX_LANGUAGE_PAGE_CANDIDATES} languages
 * still drops the last ones. Carry an unchecked stored page through the fold once one does.
 */
export function languagePageCandidates(args: {
  embedMetadata: EmbedMetadata | null | undefined
  pages: ClientLanguagePages | null | undefined
  choices: ClientLanguagePageChoices | null | undefined
  site: SiteFields | null | undefined
  primaryLanguage: string | null | undefined
}): string[] {
  const { embedMetadata, site } = args
  if (!embedMetadata || !site?.domain) return []
  const hosts = siteHosts(site.domain)
  const counting = countingLanguagePages(args)

  const reported = Object.entries(embedMetadata)
    .flatMap(([key, record]) => {
      const parts = splitMountKey(key)
      if (!parts || typeof record.locale !== 'string') return []
      if (!hosts.includes(normalizeHost(parts.domain) ?? '')) return []
      if (isPrimaryPage(site, parts.domain, parts.mount)) return []
      // The maintainer's pick, then the page counting today: one serves the canonical now, the
      // other is what a check would promote to it.
      const resting = [args.choices?.[record.locale], counting.get(record.locale)?.mount]
      const rank = resting.findIndex((mount) => sameMount(mount, parts.mount))
      return [
        {
          key,
          locale: record.locale,
          lastSeen: record.lastSeen,
          rank: rank < 0 ? resting.length : rank,
        },
      ]
    })
    .sort((a, b) => a.rank - b.rank || b.lastSeen.localeCompare(a.lastSeen))

  const taken = new Map<string, number>()
  return reported
    .map((entry) => {
      const turn = taken.get(entry.locale) ?? 0
      taken.set(entry.locale, turn + 1)
      return { key: entry.key, turn }
    })
    .sort((a, b) => a.turn - b.turn)
    .slice(0, MAX_LANGUAGE_PAGE_CANDIDATES)
    .map(({ key }) => key)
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
