/**
 * Every page a service's map runs on, one list for every reader (sydevs/SahajAtlasWeb#667): the
 * Install tab's "Your map pages", the requesting page's home view, and the page an owner publishes
 * each language on.
 *
 * Each page is in one language, and every language is alike to a reader of this list. **One store
 * lies behind it** (#1396): `canonical.pages` holds one record per page, the service's atlas
 * address included, written only by a check that loaded that page itself. A page the widget has
 * reported but no check has loaded yet is listed as unchecked, from its report.
 *
 * Which language a page serves is the maintainer's choice, never the page's own marker: the atlas
 * address serves `Clients.language`, and `site.languagePages` names the page for every other.
 * A page nobody chose falls back to what its marker attested, then to what its report said.
 *
 * Pure, and free of server imports: the Install tab shows the same answer the resolvers use.
 */
import type { RoutingMode } from '@/lib/clients/canonical'
import { isHomeRoute, isValidCanonicalDomain } from '@/lib/clients/canonical'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { SiteFields } from '@/lib/clients/site'
import { isPrimaryPage, normalizeMountPath, sameMount, siteHosts } from '@/lib/clients/site'
import type { MapPageRecord } from '@/lib/clients/verification'
import { CANONICAL_FAILURE_LIMIT, splitMountKey } from '@/lib/clients/verification'
import { localeForLanguage } from '@/lib/locales'
import type { ClientLanguagePageChoices, ClientMapPages } from '@/payload-types'
import { normalizeHost } from '@/plugins/usage/originEnforcement'

/**
 * What the checks know about one page.
 *
 * - `live` — the last check found the map, and the page is used.
 * - `query-only` — live, but its host does not serve the addresses below it, so class links on
 *   it end in `?atlas=…`.
 * - `failing` — verified, but the map was missing at the last check. Still used until
 *   {@link CANONICAL_FAILURE_LIMIT} checks in a row fail.
 * - `stopped` — that many failed, so it is no longer used.
 * - `unchecked` — chosen or reported, not yet loaded by a check.
 */
export type PageHealth = 'live' | 'query-only' | 'failing' | 'stopped' | 'unchecked'

/** One map page. */
export interface MapPage {
  /** The `origin + pathname` key the page is stored and reported under. */
  key: string
  /** The page's host, normalized. */
  domain: string
  /** The page's path: its `base` when it path-routes. */
  mount: string
  locale: string
  /** The setup page, whose address step 2 sets. */
  setup: boolean
  routing: RoutingMode
  /** The route the page shows bare: what its marker attested, else what its script reported. */
  home: string | null
  /** When a check first placed it; `null` while it does not count. */
  verifiedAt: string | null
  failureCount: number
  health: PageHealth
}

/** The `clients` fields the list is read from. Any of them may be missing from a narrow read. */
export interface MapPagesClient {
  site?: (SiteFields & { languagePages?: ClientLanguagePageChoices | null }) | null
  language?: string | null
  embedMetadata?: EmbedMetadata | null
  canonical?: { pages?: ClientMapPages | null } | null
}

/**
 * At most this many pages beside the setup page are checked per service and pass — each costs a
 * browser render, two more when it path-routes. A site has one page per language it publishes in;
 * the bound only stops a site reporting dozens of pages from spending a night's renders.
 */
export const MAX_LANGUAGE_PAGE_CANDIDATES = 8

/**
 * The page each language is published on, as a path on the service's domain.
 *
 * The atlas address **is** the choice for `Clients.language`, so there is one place a maintainer's
 * pick is stored and one rule reading it: picking another page in that language rewrites the
 * address, with everything a new address costs.
 */
export function languageChoices(client: MapPagesClient): Record<string, string> {
  const page = client.site?.page
  return {
    ...(client.site?.languagePages ?? {}),
    ...(page ? { [localeForLanguage(client.language)]: page } : {}),
  }
}

/** The ladder every page climbs, from what a check last saw. */
function healthOf(args: {
  checked: boolean
  failureCount: number
  queryOnly: boolean
}): PageHealth {
  if (!args.checked) return 'unchecked'
  if (args.failureCount >= CANONICAL_FAILURE_LIMIT) return 'stopped'
  if (args.failureCount > 0) return 'failing'
  return args.queryOnly ? 'query-only' : 'live'
}

/** The home view a page's newest report names, for a page no check has placed. */
function reportedHome(client: MapPagesClient, mount: string): string | null {
  const hosts = siteHosts(client.site?.domain)
  let newest: { home?: unknown; lastSeen: string } | null = null
  for (const [key, record] of Object.entries(client.embedMetadata ?? {})) {
    const parts = splitMountKey(key)
    if (!parts || !sameMount(parts.mount, mount)) continue
    if (!hosts.includes(normalizeHost(parts.domain) ?? '')) continue
    if (!newest || record.lastSeen > newest.lastSeen) newest = record
  }
  return isHomeRoute(newest?.home) ? newest.home : null
}

/**
 * One page, from its stored record and the reports about it.
 *
 * `verified` is deliberately kept through failures (`nextVerificationState`), so a stopped page
 * still says what the last good check saw. `verifiedAt` is what tells a reader whether it counts.
 */
function pageFrom(
  client: MapPagesClient,
  key: string,
  locale: string,
  record: MapPageRecord | undefined,
): MapPage | null {
  const parts = splitMountKey(key)
  const domain = normalizeHost(parts?.domain)
  if (!parts || !domain) return null

  const verified = record?.verified
  // Re-checked rather than trusted: the checks write this column with raw SQL, which runs no
  // JSON Schema validator (`persistMapPage`).
  const checked = !!verified && isValidCanonicalDomain(verified.domain)
  const failureCount = record?.failureCount ?? 0
  const routing = record?.routingProbe?.verdict ?? 'query'
  return {
    key,
    domain,
    mount: parts.mount,
    locale,
    setup: isPrimaryPage(client.site, parts.domain, parts.mount),
    routing,
    home: checked
      ? isHomeRoute(verified.home)
        ? verified.home
        : null
      : reportedHome(client, parts.mount),
    verifiedAt: checked && failureCount < CANONICAL_FAILURE_LIMIT ? (verified.at ?? '') : null,
    failureCount,
    health: healthOf({
      checked,
      failureCount,
      queryOnly: typeof verified?.base === 'string' && routing === 'query',
    }),
  }
}

/**
 * The pages the record itself names: the page chosen for each language, and every page a check
 * has loaded. No report is read, so {@link languagePageCandidates} can rank against this without
 * asking {@link mapPages} to rank against itself.
 */
function storedPages(client: MapPagesClient): MapPage[] {
  const stored = client.canonical?.pages ?? {}
  const host = normalizeHost(client.site?.domain)
  const locales = new Map<string, string>()
  // The chosen pages first, so a choice names the language whatever the page's own marker says.
  for (const [locale, mount] of Object.entries(languageChoices(client))) {
    if (host && mount.startsWith('/')) locales.set(`https://${host}${mount}`, locale)
  }
  for (const [key, record] of Object.entries(stored)) {
    if (!locales.has(key) && typeof record.verified?.locale === 'string')
      locales.set(key, record.verified.locale)
  }
  return onThisSite(client, [...locales]).flatMap(
    ([key, locale]) => pageFrom(client, key, locale, stored[key]) ?? [],
  )
}

/** The entries whose key names a page on the service's own domain, or its www twin. */
function onThisSite(client: MapPagesClient, entries: [string, string][]): [string, string][] {
  const hosts = siteHosts(client.site?.domain)
  return entries.filter(([key]) => {
    const parts = splitMountKey(key)
    return !!parts && hosts.includes(normalizeHost(parts.domain) ?? '')
  })
}

/**
 * Every page the map runs on: the page chosen for each language, every page a check has loaded,
 * and the reported pages tonight's check will load ({@link languagePageCandidates}).
 *
 * A page is listed once, under the language that chose it; a page nobody chose takes the language
 * its own record attests, and failing that the one its newest report named.
 */
export function mapPages(client: MapPagesClient): MapPage[] {
  const pages = storedPages(client)
  const listed = new Set(pages.map((page) => page.key))
  const reported = languagePageCandidates(client, pages).flatMap((key): [string, string][] => {
    const locale = client.embedMetadata?.[key]?.locale
    return listed.has(key) || typeof locale !== 'string' ? [] : [[key, locale]]
  })
  return [
    ...pages,
    ...onThisSite(client, reported).flatMap(
      ([key, locale]) => pageFrom(client, key, locale, undefined) ?? [],
    ),
  ]
}

/** The page chosen for a language, and the page that counts for it until a check places the pick. */
export interface PageChoice {
  /** The selected page's path: the maintainer's pick, else the page counting. */
  mount: string
  /** The page that counts: the choice once a check has placed it, else the page verified first. */
  counting: MapPage | null
}

/**
 * The page chosen for each language, keyed by locale code — the one rule, read by the resolvers
 * and the Install tab alike.
 *
 * The pick is stored as made, so it may name a page no check has placed yet, and `mount` is the
 * page the tab shows selected either way. Only a verified page can count: the pick while a check
 * has placed it, and otherwise the page verified first in that language — so a second page added
 * later, such as one city's, never displaces the main one by itself.
 */
export function chosenPages(
  client: MapPagesClient,
  pages: readonly MapPage[] = mapPages(client),
): Map<string, PageChoice> {
  const verified = new Map<string, MapPage[]>()
  for (const page of pages) {
    if (page.verifiedAt !== null)
      verified.set(page.locale, [...(verified.get(page.locale) ?? []), page])
  }

  const chosen = new Map<string, PageChoice>()
  const choices = languageChoices(client)
  for (const language of new Set([...verified.keys(), ...Object.keys(choices)])) {
    const pick = choices[language]
    const list = verified.get(language) ?? []
    const counting =
      (pick && list.find((page) => sameMount(page.mount, pick))) ||
      [...list].sort(
        (a, b) => a.verifiedAt!.localeCompare(b.verifiedAt!) || a.key.localeCompare(b.key),
      )[0] ||
      null
    const mount = pick ?? counting?.mount
    if (mount != null) chosen.set(language, { mount, counting })
  }
  return chosen
}

/** The page that counts for each language: {@link chosenPages}, confirmed by a check. */
export function countingPages(client: MapPagesClient): Map<string, MapPage> {
  return new Map(
    [...chosenPages(client)].flatMap(([language, choice]) =>
      choice.counting ? [[language, choice.counting] as const] : [],
    ),
  )
}

/** The page a `host` + `mount` names among `pages`, on either host twin. */
export function findMapPage(
  pages: readonly MapPage[],
  at: { host: string; mount: string },
): MapPage | undefined {
  const mount = normalizeMountPath(at.mount)
  return pages.find(
    (page) => siteHosts(page.domain).includes(at.host) && normalizeMountPath(page.mount) === mount,
  )
}

/**
 * The reported pages worth loading: on the service's domain, not the setup page, and reporting a
 * language.
 *
 * ⚠ **The page a language rests on is checked first, and the languages then take turns.** The
 * job prunes the keys no pass checked, so a page crowded out of the window loses its stored
 * record — and its language loses the canonical and the alternate built on it. Report order alone
 * let one busy language spend the whole window on its own pages.
 *
 * shortcut: a site reporting pages in more than {@link MAX_LANGUAGE_PAGE_CANDIDATES} languages
 * still drops the last ones. Carry an unchecked stored page through the prune once one does.
 */
export function languagePageCandidates(
  client: MapPagesClient,
  stored: readonly MapPage[] = storedPages(client),
): string[] {
  const { embedMetadata, site } = client
  if (!embedMetadata || !site?.domain) return []
  const hosts = siteHosts(site.domain)
  const choices = languageChoices(client)
  const counting = chosenPages(client, stored)

  const reported = Object.entries(embedMetadata)
    .flatMap(([key, record]) => {
      const parts = splitMountKey(key)
      if (!parts || typeof record.locale !== 'string') return []
      if (!hosts.includes(normalizeHost(parts.domain) ?? '')) return []
      if (isPrimaryPage(site, parts.domain, parts.mount)) return []
      // The maintainer's pick, then the page counting today: one serves the canonical now, the
      // other is what a check would promote to it.
      const ranked = [choices[record.locale], counting.get(record.locale)?.counting?.mount]
      const rank = ranked.findIndex((mount) => sameMount(mount, parts.mount))
      return [
        {
          key,
          locale: record.locale,
          lastSeen: record.lastSeen,
          rank: rank < 0 ? ranked.length : rank,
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
