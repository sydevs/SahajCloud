/**
 * Every page a service's map runs on, one list for every reader (sydevs/SahajAtlasWeb#667): the
 * Install tab's "Your map pages", the requesting page's home view, and each language's page.
 *
 * **One store lies behind it** (#1396): `canonical.pages` holds one record per page, the atlas
 * address included, written only by a check that loaded that page. A page no check has loaded is
 * listed as unchecked — from its report, or from the site naming it (`nominatedPages`, #1414). A
 * page speaks the language a check saw the map run in; until one has, the record names
 * `Clients.language` for the atlas address ({@link setupPageLocale}), else the maintainer's pick
 * (`site.languagePages`), else its report.
 *
 * Pure, and free of server imports: the Install tab shows the same answer the resolvers use.
 */
import type { RoutingMode } from '@/lib/clients/canonical'
import { isHomeRoute, isValidCanonicalDomain } from '@/lib/clients/canonical'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import type { MapPageRow } from '@/lib/clients/site'
import {
  asksInSiteLanguage,
  isPrimaryPage,
  mapPageKey,
  normalizeMountPath,
  sameMount,
  siteHosts,
} from '@/lib/clients/site'
import type { MapPageRecord } from '@/lib/clients/verification'
import { CANONICAL_FAILURE_LIMIT, splitMountKey } from '@/lib/clients/verification'
import { isValidLocale, localeForLanguage } from '@/lib/locales'
import type { ClientNominatedPages } from '@/payload-types'
import { normalizeHost } from '@/plugins/usage/originEnforcement'

/**
 * What the checks know about one page. `live`: the last check found the map. `query-only`: live,
 * but its host does not serve the addresses below it, so class links end in `?atlas=…`. `failing`:
 * the map was missing at the last check, still used until {@link CANONICAL_FAILURE_LIMIT} fail in a
 * row. `stopped`: that many failed. `unchecked`: chosen or reported, not yet loaded by a check.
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
export interface MapPagesClient extends MapPageRow {
  language?: string | null
  embedMetadata?: EmbedMetadata | null
  nominatedPages?: ClientNominatedPages
}

/**
 * At most this many pages beside the setup page are checked per service and pass — each costs a
 * browser render, two more when it path-routes. A site has one page per language it publishes in;
 * the bound only stops a site reporting dozens of pages from spending a night's renders.
 */
export const MAX_LANGUAGE_PAGE_CANDIDATES = 8

/**
 * The language a checked page speaks: what a check saw, or the widget's report where that is newer,
 * `null` before any check. Both name the page's own language, never a visitor's choice
 * (sydevs/SahajAtlasWeb#739), so a newer report is the host changing it — taken at once rather than
 * left to the next night. ⚠ A report re-labels a page a check placed; it never makes one count.
 */
function checkedLocale(client: MapPagesClient, key: string | null): string | null {
  const verified = key ? client.canonical?.pages?.[key]?.verified : undefined
  const report = key ? client.embedMetadata?.[key] : undefined
  if (!verified) return null
  const locale =
    report?.locale && report.lastSeen > (verified.at ?? '') ? report.locale : verified.locale
  return locale && isValidLocale(locale) ? locale : null
}

/**
 * The language the atlas address speaks: its checked language (`checkedLocale`), else
 * `Clients.language`.
 *
 * The page wins because its host asks for search details in its own language, so a setting that
 * disagrees hands every page below it a canonical on another site. A host that asks in the setting
 * itself ({@link asksInSiteLanguage}) is the reverse, and there the setting wins.
 */
export function setupPageLocale(client: MapPagesClient): string {
  const { site, language } = client
  const seen = asksInSiteLanguage(site?.track)
    ? null
    : checkedLocale(client, mapPageKey(site?.domain, site?.page))
  return seen ?? localeForLanguage(language)
}

/**
 * The page each language is published on, as a path on the service's domain.
 *
 * The atlas address **is** the choice for the language it speaks, so picking another page in that
 * language rewrites the address. A pick for any other language stands until a check sees its page
 * in a different one.
 */
function languageChoices(client: MapPagesClient): Record<string, string> {
  const page = client.site?.page
  const picks = Object.entries(client.site?.languagePages ?? {}).filter(
    ([locale, mount]) =>
      (checkedLocale(client, mapPageKey(client.site?.domain, mount)) ?? locale) === locale,
  )
  return {
    ...Object.fromEntries(picks),
    ...(page ? { [setupPageLocale(client)]: page } : {}),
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

/** A page's key, split once: every reader below takes the parse rather than redoing it. */
interface PageKey {
  key: string
  domain: string
  mount: string
  locale: string
}

/**
 * The home view each page's newest report names, by normalized path — built once per pass.
 *
 * A site near `MAX_EMBED_MOUNTS` reports hundreds of pages, and this is read for every page no
 * check has placed, so scanning the reports per page was quadratic in the two things that grow.
 */
function reportedHomes(client: MapPagesClient, hosts: readonly string[]): Map<string, string> {
  const newest = new Map<string, { home?: unknown; lastSeen: string }>()
  for (const [key, record] of Object.entries(client.embedMetadata ?? {})) {
    const parts = splitMountKey(key)
    if (!parts || !hosts.includes(normalizeHost(parts.domain) ?? '')) continue
    const mount = normalizeMountPath(parts.mount)
    const seen = newest.get(mount)
    if (!seen || record.lastSeen > seen.lastSeen) newest.set(mount, record)
  }
  return new Map(
    [...newest].flatMap(([mount, record]) =>
      isHomeRoute(record.home) ? [[mount, record.home] as const] : [],
    ),
  )
}

/**
 * One page, from its stored record and the reports about it.
 *
 * `verified` is deliberately kept through failures (`nextVerificationState`), so a stopped page
 * still says what the last good check saw. `verifiedAt` is what tells a reader whether it counts.
 */
function pageFrom(
  site: MapPagesClient['site'],
  homes: ReadonlyMap<string, string>,
  { key, domain, mount, locale }: PageKey,
  record: MapPageRecord | undefined,
): MapPage {
  const verified = record?.verified
  // Re-checked rather than trusted: the checks write this column with raw SQL, which runs no
  // JSON Schema validator (`persistMapPage`).
  const checked = !!verified && isValidCanonicalDomain(verified.domain)
  const failureCount = record?.failureCount ?? 0
  const routing = record?.routingProbe?.verdict ?? 'query'
  return {
    key,
    domain,
    mount,
    locale,
    setup: isPrimaryPage(site, domain, mount),
    routing,
    home: checked
      ? isHomeRoute(verified.home)
        ? verified.home
        : null
      : (homes.get(normalizeMountPath(mount)) ?? null),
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
 * Each page's key and the language it speaks, once: the page chosen for each language, then every
 * page a check has loaded, then — where `candidates` is given — the pages tonight's check will
 * load, whether the widget reported them or the site merely named them.
 *
 * A key off the service's own domain is dropped here, so nothing below parses it again.
 */
function pageKeys(client: MapPagesClient, candidates: readonly string[] = []): PageKey[] {
  const hosts = siteHosts(client.site?.domain)
  const keys = new Map<string, PageKey>()
  const add = (key: null | string, locale: string | null | undefined) => {
    if (!key || typeof locale !== 'string' || keys.has(key)) return
    const parts = splitMountKey(key)
    const domain = normalizeHost(parts?.domain)
    if (!parts || !domain || !hosts.includes(domain)) return
    keys.set(key, { key, domain, mount: parts.mount, locale })
  }

  // The chosen pages first: the atlas address can speak the setting's language over its marker's.
  for (const [locale, mount] of Object.entries(languageChoices(client)))
    add(mapPageKey(client.site?.domain, mount), locale)
  for (const key of Object.keys(client.canonical?.pages ?? {})) add(key, checkedLocale(client, key))
  // A report is an observation and a nomination only a claim, so where both name one page the
  // report's language wins — `add` keeps the first answer for a key.
  for (const key of candidates)
    add(key, client.embedMetadata?.[key]?.locale ?? client.nominatedPages?.[key]?.locale)
  return [...keys.values()]
}

/** The store and the reports, read once for however many passes a caller makes over them. */
function pageReader(client: MapPagesClient): (candidates?: readonly string[]) => MapPage[] {
  const stored = client.canonical?.pages ?? {}
  const homes = reportedHomes(client, siteHosts(client.site?.domain))
  return (candidates = []) =>
    pageKeys(client, candidates).map((page) => pageFrom(client.site, homes, page, stored[page.key]))
}

/**
 * The pages the record itself names: the page chosen for each language, and every page a check
 * has loaded. No report is read, so {@link languagePageCandidates} can rank against this without
 * asking {@link mapPages} to rank against itself.
 */
function storedPages(client: MapPagesClient): MapPage[] {
  return pageReader(client)()
}

/**
 * Every page the map runs on: the page chosen for each language, every page a check has loaded,
 * and the reported pages tonight's check will load ({@link languagePageCandidates}).
 *
 * A page is listed once, under the language a check saw it in, and before one under the language
 * that chose it, else the one its newest report named.
 */
export function mapPages(client: MapPagesClient): MapPage[] {
  const read = pageReader(client)
  const stored = read()
  const candidates = languagePageCandidates(client, stored)
  return candidates.length ? read(candidates) : stored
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
 * The pages worth loading: on the service's domain, not the setup page, and carrying a language —
 * every page the widget reported, and every page the site named as a translation of one (#1414).
 *
 * ⚠ **The page a language rests on is checked first, and the languages then take turns.** The job
 * prunes the keys no pass checked, so a page crowded out loses its stored record, and its language
 * the canonical built on it. Report order alone let one busy language spend the whole window.
 *
 * ⚠ **Being named is its own tier, behind every reported page.** One report stamps all the pages
 * it names alike, so on recency a page nobody has opened ranks with the site's freshest report.
 *
 * shortcut: nothing ages an unchecked page upward, so a site with pages in more than
 * {@link MAX_LANGUAGE_PAGE_CANDIDATES} languages has the same first eight checked nightly and the
 * rest never — reachable at eight languages now, where it took eight reporting ones. Upgrade when
 * a service publishes in more: order the window by when each page was last checked, and carry a
 * page it drops through the prune.
 */
export function languagePageCandidates(
  client: MapPagesClient,
  stored: readonly MapPage[] = storedPages(client),
): string[] {
  const { embedMetadata, nominatedPages, site } = client
  // A narrow read that selected neither store — the ownership resolvers' — answers before
  // `chosenPages` is computed, as it did when reports were the only source.
  if (!site?.domain || (!embedMetadata && !nominatedPages)) return []
  const hosts = siteHosts(site.domain)
  const choices = languageChoices(client)
  const counting = chosenPages(client, stored)

  const candidate = (key: string, locale: unknown, lastSeen: string) => {
    const parts = splitMountKey(key)
    if (!parts || typeof locale !== 'string') return []
    if (!hosts.includes(normalizeHost(parts.domain) ?? '')) return []
    if (isPrimaryPage(site, parts.domain, parts.mount)) return []
    // The maintainer's pick, then the page counting today: one serves the canonical now, the
    // other is what a check would promote to it.
    const ranked = [choices[locale], counting.get(locale)?.counting?.mount]
    const rank = ranked.findIndex((mount) => sameMount(mount, parts.mount))
    return [{ key, locale, lastSeen, rank: rank < 0 ? ranked.length : rank }]
  }

  const order = (a: { rank: number; lastSeen: string; key: string }, b: typeof a) =>
    a.rank - b.rank ||
    b.lastSeen.localeCompare(a.lastSeen) ||
    // One report stamps every page it names alike, so without this the order among a site's
    // nominations — and so which of them the window takes — would be arbitrary.
    a.key.localeCompare(b.key)

  const reported = Object.entries(embedMetadata ?? {}).flatMap(([key, record]) =>
    candidate(key, record.locale, record.lastSeen),
  )
  // Keyed on what was accepted, not on what the column holds: a page reported with no language
  // yields no candidate, and the nomination is then the only thing saying which language it is
  // in — the same precedence `pageKeys` applies to the listing.
  const reportedKeys = new Set(reported.map(({ key }) => key))
  const named = Object.entries(nominatedPages ?? {}).flatMap(([key, record]) =>
    reportedKeys.has(key) ? [] : candidate(key, record.locale, record.lastSeen),
  )

  // Sorted apart and concatenated, which **is** the tier: being named is the whole of what puts
  // an entry behind every reported page, so no entry carries a flag saying so.
  const taken = new Map<string, number>()
  return [...reported.sort(order), ...named.sort(order)]
    .map((entry) => {
      const turn = taken.get(entry.locale) ?? 0
      taken.set(entry.locale, turn + 1)
      return { key: entry.key, turn }
    })
    .sort((a, b) => a.turn - b.turn)
    .slice(0, MAX_LANGUAGE_PAGE_CANDIDATES)
    .map(({ key }) => key)
}
