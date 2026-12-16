/**
 * Every page a service's map runs on, one list for every reader (sydevs/SahajAtlasWeb#667): the
 * Install tab's "Your map pages", the requesting page's home view, and the page an owner publishes
 * each language on.
 *
 * Each page is in one language, and every language is alike to a reader of this list. Two stores
 * lie behind it. The setup page (`site.page`, in {@link setupPageLocale}) is what the install checks
 * load and the region is owned through, so its state is `canonical.verification`. Every other page
 * is found, never configured: the widget reports it with its language, the VerifyEmbeds job loads
 * it and records what its marker attests (`canonical.pages`), and a report not yet loaded is listed
 * as unchecked. The page chosen for a language is the setup page in its own language, and
 * elsewhere the maintainer's pick (`site.languagePages`) while it is verified, else the first page
 * verified there.
 *
 * Pure, and free of server imports: the Install tab shows the same answer the resolvers use.
 */
import type { RoutingMode } from '@/lib/clients/canonical'
import { isHomeRoute, isValidCanonicalDomain, ROUTING_MODES } from '@/lib/clients/canonical'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { SiteFields } from '@/lib/clients/site'
import {
  asksInSiteLanguage,
  isPrimaryPage,
  normalizeMountPath,
  sameMount,
  siteHosts,
} from '@/lib/clients/site'
import { CANONICAL_FAILURE_LIMIT, splitMountKey } from '@/lib/clients/verification'
import { isValidLocale, localeForLanguage } from '@/lib/locales'
import type { Client, ClientLanguagePageChoices, ClientLanguagePages } from '@/payload-types'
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
 * - `unchecked` — reported by the widget, not yet loaded by a check.
 */
type PageHealth = 'live' | 'query-only' | 'failing' | 'stopped' | 'unchecked'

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
  site?:
    | (SiteFields & {
        languagePages?: ClientLanguagePageChoices | null
        track?: NonNullable<Client['site']>['track']
      })
    | null
  language?: string | null
  embedMetadata?: EmbedMetadata | null
  canonical?: {
    pages?: ClientLanguagePages | null
    verification?: {
      verified?: {
        domain?: string | null
        mount?: string | null
        at?: string | null
        locale?: string | null
        base?: string | null
        home?: string | null
      } | null
      failureCount?: number | null
      routingProbe?: { verdict?: RoutingMode | null } | null
    } | null
  } | null
}

/**
 * At most this many pages beside the setup page are checked per service and pass — each costs a
 * browser render, two more when it path-routes. A site has one page per language it publishes in;
 * the bound only stops a site reporting dozens of pages from spending a night's renders.
 */
export const MAX_LANGUAGE_PAGE_CANDIDATES = 8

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

/** The snapshot of the install check, while it is still of the setup page. */
function setupSnapshot({ site, canonical }: MapPagesClient) {
  const verified = canonical?.verification?.verified
  return verified &&
    isValidCanonicalDomain(verified.domain) &&
    isPrimaryPage(site, verified.domain, verified.mount ?? '/')
    ? verified
    : null
}

/**
 * The language the setup page speaks: the one a check saw the map run in, else `Clients.language`.
 *
 * The page wins because its host asks for search details in its own language, so a record that
 * disagrees hands every page below it a canonical on another site. A host that asks in the setting
 * itself ({@link asksInSiteLanguage}) is the reverse, and there the setting wins.
 */
export function setupPageLocale(client: MapPagesClient): string {
  const seen = asksInSiteLanguage(client.site?.track) ? null : setupSnapshot(client)?.locale
  return seen && isValidLocale(seen) ? seen : localeForLanguage(client.language)
}

/** The setup page, its state read from the install check while that check was of this page. */
function setupPage(client: MapPagesClient): MapPage | null {
  const { site } = client
  const domain = normalizeHost(site?.domain)
  if (!domain || !site?.page) return null
  const verification = client.canonical?.verification
  const verified = setupSnapshot(client)
  const checked = verified !== null
  const failureCount = checked ? (verification?.failureCount ?? 0) : 0
  return {
    key: `https://${domain}${site.page}`,
    domain: checked ? verified.domain! : domain,
    mount: checked ? (verified.mount ?? '/') : site.page,
    locale: setupPageLocale(client),
    setup: true,
    routing: verification?.routingProbe?.verdict ?? 'query',
    home: checked
      ? isHomeRoute(verified.home)
        ? verified.home
        : null
      : reportedHome(client, site.page),
    verifiedAt: checked && failureCount < CANONICAL_FAILURE_LIMIT ? (verified.at ?? '') : null,
    failureCount,
    health: healthOf({
      checked,
      failureCount,
      queryOnly:
        typeof verified?.base === 'string' && verification?.routingProbe?.verdict === 'query',
    }),
  }
}

/** The pages a check has loaded beside the setup page. */
function storedPages(client: MapPagesClient): MapPage[] {
  const hosts = siteHosts(client.site?.domain)
  return Object.entries(client.canonical?.pages ?? {}).flatMap(([key, page]) => {
    const parts = splitMountKey(key)
    const domain = normalizeHost(parts?.domain)
    if (!parts || !domain || typeof page.locale !== 'string' || !hosts.includes(domain)) return []
    if (isPrimaryPage(client.site, parts.domain, parts.mount)) return []
    const failureCount = page.failureCount ?? 0
    const routing = page.routing && ROUTING_MODES.includes(page.routing) ? page.routing : 'query'
    return [
      {
        key,
        domain,
        mount: parts.mount,
        locale: page.locale,
        setup: false,
        routing,
        home: page.verifiedAt
          ? isHomeRoute(page.home)
            ? page.home
            : null
          : reportedHome(client, parts.mount),
        verifiedAt: page.verifiedAt ?? null,
        failureCount,
        health: page.verifiedAt
          ? healthOf({
              checked: true,
              failureCount,
              queryOnly: typeof page.base === 'string' && routing === 'query',
            })
          : 'stopped',
      },
    ]
  })
}

/**
 * Every page the map runs on: the setup page, the pages a check has loaded, and the reported
 * pages tonight's check will load ({@link languagePageCandidates}).
 */
export function mapPages(client: MapPagesClient): MapPage[] {
  const setup = setupPage(client)
  const stored = storedPages(client)
  const pages = [...(setup ? [setup] : []), ...stored]
  for (const key of languagePageCandidates(client, stored)) {
    const parts = splitMountKey(key)
    const locale = client.embedMetadata?.[key]?.locale
    if (!parts || !locale || client.canonical?.pages?.[key]) continue
    pages.push({
      key,
      domain: normalizeHost(parts.domain) ?? parts.domain,
      mount: parts.mount,
      locale,
      setup: false,
      routing: 'query',
      home: reportedHome(client, parts.mount),
      verifiedAt: null,
      failureCount: 0,
      health: 'unchecked',
    })
  }
  return pages
}

/** The page chosen for a language, and the page that counts for it until a check places the pick. */
export interface PageChoice {
  /** The selected page's path: the setup page, the maintainer's pick, else the page counting. */
  mount: string
  /** The page that counts: the choice once a check has placed it, else the page verified first. */
  counting: MapPage | null
}

/**
 * The page chosen for each language, keyed by locale code — the one rule, read by the resolvers
 * and the Install tab alike.
 *
 * In the setup page's own language the choice is the setup page. Elsewhere the maintainer's pick
 * is stored as made, so it may name a page no check has placed yet, and `mount` is the page the
 * tab shows selected either way. Only a verified page can count: the pick while a check has placed
 * it, and otherwise the page verified first in that language — so a second page added later, such
 * as one city's, never displaces the main one by itself.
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
  const setup = pages.find((page) => page.setup)
  if (setup)
    chosen.set(setup.locale, {
      mount: setup.mount,
      counting: setup.verifiedAt === null ? null : setup,
    })

  const choices = client.site?.languagePages ?? {}
  for (const language of new Set([...verified.keys(), ...Object.keys(choices)])) {
    if (chosen.has(language)) continue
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
 * job's fold keeps only the keys a pass checked, so a page crowded out of the window loses its
 * stored record — and its language loses the canonical and the alternate built on it. Report
 * order alone let one busy language spend the whole window on its own pages.
 *
 * shortcut: a site reporting pages in more than {@link MAX_LANGUAGE_PAGE_CANDIDATES} languages
 * still drops the last ones. Carry an unchecked stored page through the fold once one does.
 */
export function languagePageCandidates(
  client: MapPagesClient,
  stored: readonly MapPage[] = storedPages(client),
): string[] {
  const { embedMetadata, site } = client
  if (!embedMetadata || !site?.domain) return []
  const hosts = siteHosts(site.domain)
  const counting = chosenPages(client, stored)
  const choices = site.languagePages ?? {}

  const reported = Object.entries(embedMetadata)
    .flatMap(([key, record]) => {
      const parts = splitMountKey(key)
      if (!parts || typeof record.locale !== 'string') return []
      if (!hosts.includes(normalizeHost(parts.domain) ?? '')) return []
      if (isPrimaryPage(site, parts.domain, parts.mount)) return []
      // The maintainer's pick, then the page counting today: one serves the canonical now, the
      // other is what a check would promote to it.
      const resting = [choices[record.locale], counting.get(record.locale)?.counting?.mount]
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
