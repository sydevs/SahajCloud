/**
 * Where a service's atlas lives: one domain, and one primary page on it.
 *
 * `site.domain` is the whole of a key's origin allowlist, and `site.domain` +
 * `site.page` is the page the service verifies, routes from, and — when it owns
 * its region — publishes canonical URLs on. Shared by the `Clients` schema, the
 * Install tab, the origin check, and the verification and claim paths, so none
 * of them can disagree about which page is meant.
 *
 * Deep import, not the `@/plugins/usage` barrel: the Install tab is a client
 * component, and the barrel pulls the pg pool into the browser (`src/AGENTS.md`).
 */
import { isValidCanonicalDomain } from '@/lib/clients/canonical'
import type {
  EmbedMetadata,
  EmbedMountObservation,
  EmbedMountRecord,
} from '@/lib/clients/embedMetadata'
import type { MapPageRecord } from '@/lib/clients/verification'
import { splitMountKey } from '@/lib/clients/verification'
import { addDays } from '@/lib/eventVerification/periods'
import type { ClientEmbedOptions, ClientLanguagePageChoices, ClientMapPages } from '@/payload-types'
import { normalizeHost } from '@/plugins/usage/originEnforcement'

/** What every part of the CMS knows of a track. The Install tab adds its wording (`TRACK_META`). */
export interface TrackFacts {
  platform: 'custom' | 'wordpress' | 'wix' | 'squarespace' | 'iframe' | 'app'
  /**
   * Whether a class can have a search listing of its own. Not in an app or an iframe, and not on
   * Squarespace, whose own canonical tag sends every class address back to the page. The search
   * checks run only where it can, since elsewhere they could only fail.
   */
  searchListings: boolean
  /**
   * Whether the widget can put a class's address in the page's URL at all: not in an iframe or an
   * app. Every other embed has class addresses, as `?atlas=` links at the least.
   */
  classAddresses: boolean
  /**
   * Whether the host asks the CMS in `Clients.language` rather than in its page's own language:
   * the Wix router answers before Wix renders the page, and Wix Multilingual leaves the main
   * language out of the address it hands over. The search checks then compare in the setting.
   */
  asksInSiteLanguage: boolean
}

const SITE = { searchListings: true, classAddresses: true, asksInSiteLanguage: false } as const
const APP = {
  platform: 'app',
  searchListings: false,
  classAddresses: false,
  asksInSiteLanguage: false,
} as const

/** Every track, as `site.track` stores it. Its order is the stored enum's. */
export const TRACKS = {
  custom: { ...SITE, platform: 'custom' },
  'wp-selfhosted': { ...SITE, platform: 'wordpress' },
  'wp-com': { ...SITE, platform: 'wordpress' },
  wix: { ...SITE, platform: 'wix', asksInSiteLanguage: true },
  squarespace: { ...SITE, platform: 'squarespace', searchListings: false },
  iframe: { ...SITE, platform: 'iframe', searchListings: false, classAddresses: false },
  'react-native': APP,
  swift: APP,
  kotlin: APP,
  'other-app': APP,
} as const satisfies Record<string, TrackFacts>

export type SiteTrack = keyof typeof TRACKS

export const SITE_TRACKS = Object.keys(TRACKS) as SiteTrack[]

export type Platform = TrackFacts['platform']

/** What a mobile app can be written in, as the Install tab offers it. */
export type AppTrackId = {
  [Id in SiteTrack]: (typeof TRACKS)[Id]['platform'] extends 'app' ? Id : never
}[SiteTrack]

/** `TrackFacts.searchListings`, for a track not chosen yet too. */
export function hasSearchListings(track: SiteTrack | null | undefined): boolean {
  return !track || TRACKS[track].searchListings
}

/** `TrackFacts.asksInSiteLanguage`, for a track not chosen yet too. */
export function asksInSiteLanguage(track: SiteTrack | null | undefined): boolean {
  return Boolean(track && TRACKS[track].asksInSiteLanguage)
}

/**
 * The smallest element the atlas can be browsed in, quoted from the widget.
 *
 * ⚠ **Quoted, never decided here.** `src/views/InlineEmbedView/fit.ts` in SahajAtlasWeb decides,
 * and reports the box it refused on the readiness marker's `tooSmall` (#1264); a drifted copy
 * describes a box the atlas is happy with. The height counts only where the element cannot grow.
 */
const MIN_EMBED_WIDTH_PX = 280
const MIN_EMBED_HEIGHT_PX = 360

/** A box as every sentence about one spells it: width, a multiplication sign, height. */
export function formatEmbedBox(box: { height: number; width: number }): string {
  return `${box.width}×${box.height}`
}

/** The floors above, spelled by the one function, so no sentence quotes them by hand. */
export const MIN_EMBED_BOX = formatEmbedBox({
  height: MIN_EMBED_HEIGHT_PX,
  width: MIN_EMBED_WIDTH_PX,
})

/**
 * How tall a pasted `<iframe>` is, as the CSS height `site.embed.height` stores.
 *
 * Only a frame takes one: a script embed sizes itself, overriding any height its host gives it
 * (sydevs/SahajAtlasWeb `docs/embedding.md`, "Sizing the element"). A free value is not offered
 * because a frame under the floors above shows its heading and an Expand map button in place of
 * the atlas.
 */
export const EMBED_HEIGHTS = ['640px', '80vh', '100vh'] as const

export type EmbedHeight = (typeof EMBED_HEIGHTS)[number]

/**
 * The height a framed atlas drops the map at, sending `map=false`.
 *
 * ⚠ sydevs/SahajAtlasWeb `docs/embedding.md` ("Embedding in an iframe") asks for `map=false` in a
 * frame unless the frame is large, and the two viewport heights are the large ones. A framed map
 * opens in a new tab rather than over the page, so in a short box the list is what a visitor can
 * use — and `map=false` leaves no map to open at all.
 */
export const LIST_ONLY_EMBED_HEIGHT: EmbedHeight = '640px'

/**
 * The colour scheme a framed atlas is pinned to: the widget's own `theme` values. `auto` matches
 * the colour behind a script embed, which a frame cannot see, so in a frame it follows the
 * visitor's device.
 */
export const EMBED_THEMES = ['auto', 'light', 'dark'] as const

export type EmbedTheme = (typeof EMBED_THEMES)[number]

/** What the Install tab builds the iframe snippet from, as `site.embed` stores it. */
export type EmbedOptions = NonNullable<ClientEmbedOptions>

/** The iframe snippet's choices before a volunteer makes any. */
export const DEFAULT_EMBED: Required<EmbedOptions> = { height: '80vh', theme: 'auto' }

/** What a service's `site` group holds, as far as these helpers read it. */
export interface SiteFields {
  domain?: string | null
  page?: string | null
}

/**
 * The hosts a service's key is accepted from: its domain, and the same domain
 * with or without `www.`.
 *
 * ⚠ **One domain, exactly, plus its twin.** A site served at both
 * `sahajayoga.ca` and `www.sahajayoga.ca` is one site, and the browser sends
 * whichever the visitor typed; any other host is another site, which needs a
 * record of its own. Empty when no domain is set, which the origin check reads
 * as "no browser origin to enforce".
 */
export function siteHosts(domain: string | null | undefined): string[] {
  const host = normalizeHost(domain)
  if (!host || host.startsWith('*.')) return []
  const twin = host.startsWith('www.') ? host.slice(4) : `www.${host}`
  return twin.includes('.') ? [host, twin] : [host]
}

/**
 * Whether a service has a domain at all, whether or not it names a usable host.
 *
 * ⚠ **Not the same question as `siteHosts` being empty, and the origin gate owes
 * both.** `siteHosts` answers `[]` for a service with no domain *and* for one
 * whose domain is no bare host — a wildcard, or a value raw SQL wrote past
 * `siteDomainValidate`. Reading those two alike turns the gate off for the
 * second: a key restricted to `*.sahajayoga.ca` would be accepted from every
 * origin. A domain we refuse is a misconfigured site, and gets no origin.
 */
export function hasSiteDomain(domain: string | null | undefined): boolean {
  return Boolean(domain?.trim())
}

/**
 * The key one page on a service's site is stored, reported and checked under:
 * `origin + pathname`, always `https` on the bare host.
 *
 * ⚠ **The one spelling of that key** (#1396). It is the identity of a record in
 * `canonical.pages`, so a second spelling files a record where nothing looks for
 * it. `splitMountKey` is its inverse.
 */
export function mapPageKey(
  domain: string | null | undefined,
  path: string | null | undefined,
): string | null {
  const host = normalizeHost(domain)
  if (!host || host.startsWith('*.') || !path || !path.startsWith('/')) return null
  return `https://${host}${path}`
}

/**
 * The service's atlas address as a URL, or `null` until both halves are set.
 *
 * A page that is only reachable over plain http is not one the CMS will verify,
 * and so not one it will publish.
 */
export function primaryPageUrl(site: SiteFields | null | undefined): string | null {
  return mapPageKey(site?.domain, site?.page)
}

/** The page a verified embed was found on, which outlives a change to the service's own page. */
export function verifiedPageUrl(verified: { domain: string; mount: string }): string {
  return `https://${verified.domain}${verified.mount}`
}

/**
 * What a service is called to the public — a registrant email's sender name:
 * its own `title`, else its site's domain. `null` when it has neither; the
 * internal `label` is never a fallback.
 */
export function clientPublicTitle(client: {
  title?: string | null
  site?: SiteFields | null
}): string | null {
  return client.title?.trim() || client.site?.domain?.trim() || null
}

/** A mount path, compared the way two spellings of one page should be. */
export function normalizeMountPath(mount: string): string {
  const [path, query] = mount.split('?')
  const trimmed = `/${path.split('/').filter(Boolean).join('/')}`
  return query ? `${trimmed}?${query}` : trimmed
}

/** Whether two paths name the same page, however each spells its trailing slash. */
export function sameMount(a: string | null | undefined, b: string | null | undefined): boolean {
  return a != null && b != null && normalizeMountPath(a) === normalizeMountPath(b)
}

/** The host and mount a page's bare address names, or `null` when it names none. */
export function pageOf(page: string): { host: string; mount: string } | null {
  const parts = URL.canParse(page) ? splitMountKey(page) : null
  const host = normalizeHost(parts?.domain)
  return parts && host ? { host, mount: normalizeMountPath(parts.mount) } : null
}

/**
 * Whether `host` + `mount` is the site's page: on its domain or www twin, with
 * the path however its trailing slash is spelled. The one comparison for "is
 * this still the service's page", read by region ownership, the SEO checks and
 * the Install tab.
 */
export function isPrimaryPage(
  site: SiteFields | null | undefined,
  host: string | null | undefined,
  mount: string | null | undefined,
): boolean {
  // A blank page is no page, where `normalizeMountPath` would read it as the root.
  if (!site?.page) return false
  return siteHosts(site.domain).includes(normalizeHost(host) ?? '') && sameMount(site.page, mount)
}

/**
 * A `clients` row as every map-page reader needs it: where the atlas lives, and what the checks
 * stored for each page. One declaration, extended by `MapPagesClient` and {@link OwnershipFields}
 * rather than restated (#1396).
 */
export interface MapPageRow {
  site?:
    (SiteFields & { languagePages?: ClientLanguagePageChoices; track?: SiteTrack | null }) | null
  canonical?: { pages?: ClientMapPages | null } | null
}

/**
 * What the checks stored for the page the service's atlas address names — the one lookup every
 * reader of that fact shares (#1396).
 *
 * ⚠ **The key is {@link primaryPageUrl}, so a changed address reads as an unchecked page rather
 * than as the old page's record**, which is what stops a service that has moved its atlas from
 * publishing links to the page it left.
 */
export function setupPageRecord(row: MapPageRow): MapPageRecord | null {
  const key = primaryPageUrl(row.site)
  return (key && row.canonical?.pages?.[key]) || null
}

/** The fields region ownership reads off a `clients` row. */
export interface OwnershipFields extends MapPageRow {
  enabled?: boolean | null
  canonical?: (MapPageRow['canonical'] & { owned?: boolean | null }) | null
}

/**
 * The verified host a row can publish its region's links on: a bare host, still
 * the service's current page. `regionOwners.ts` applies it to the rows its
 * query already narrowed to active owners.
 *
 * ⚠ **Ownership follows the atlas address, never `Clients.language`.** Changing
 * the setting never moves the region's links to another page.
 */
export function verifiedHomeHost(row: OwnershipFields): string | null {
  const verified = setupPageRecord(row)?.verified
  // ⚠ The snapshot is interrogated although the key already selected it: the checks write this
  // column with raw SQL, past the JSON Schema that would have refused a host like `example.org:8080`
  // (`regionOwners.ts`). What a canonical URL is built from is this host, so this is where it is
  // judged.
  if (!isValidCanonicalDomain(verified?.domain)) return null
  return isPrimaryPage(row.site, verified.domain, verified.mount ?? '/') ? verified.domain : null
}

/**
 * The host a row in hand is the home for its region's links on, or `null` —
 * the read rule `regionOwners.ts` queries by, for a reader already holding the
 * row: active, `canonical.owned`, and {@link verifiedHomeHost}. Registrant
 * emails link to the site only while it holds; the Install tab says so only
 * while it holds.
 */
export function ownedHost(row: OwnershipFields): string | null {
  return row.enabled === true && row.canonical?.owned === true ? verifiedHomeHost(row) : null
}

/** A report from the page being installed, as {@link reportedMountsFor} finds it. */
export interface ReportedMount {
  /** The `origin + pathname` key `embedMetadata` is keyed by. */
  key: string
  host: string
  mount: string
  lastSeen?: string
  record: EmbedMountRecord
}

/**
 * How long an app's map may go unopened before anyone is asked about it. Two months, because a
 * small app has quiet weeks, and the question is only worth an email once it probably broke.
 */
export const APP_QUIET_DAYS = 60

/** Whether an app's map was last opened long enough ago to ask about. */
export const isQuiet = (lastSeen: string, now: Date): boolean =>
  new Date(lastSeen) < addDays(now, -APP_QUIET_DAYS)

/**
 * The widget's reports from one page, newest first — the live host wins over a
 * staging copy reported last month.
 *
 * Matched on the path, and on the domain or its www twin when one is set (the
 * browser reports whichever the visitor typed). A WordPress permalink mount
 * (`/?p=42`) is compared with its query intact, because that query *is* the
 * page there.
 */
export function reportedMountsFor(
  embedMetadata: EmbedMetadata | null | undefined,
  site: SiteFields | null | undefined,
): ReportedMount[] {
  if (!embedMetadata || typeof embedMetadata !== 'object' || !site?.page) return []

  const wanted = normalizeMountPath(site.page)
  const hosts = siteHosts(site.domain)
  const mounts: ReportedMount[] = []
  for (const [key, record] of Object.entries(embedMetadata)) {
    const split = splitMountKey(key)
    if (!split || normalizeMountPath(split.mount) !== wanted) continue
    if (hosts.length > 0 && !hosts.includes(normalizeHost(split.domain) ?? '')) continue
    mounts.push({ key, host: split.domain, mount: split.mount, lastSeen: record.lastSeen, record })
  }
  return mounts.sort((a, b) => (b.lastSeen ?? '').localeCompare(a.lastSeen ?? ''))
}

/**
 * Whether a page can give each class a link of its own: the widget runs in the
 * page itself, not a frame, and can write the page's address.
 *
 * ⚠ **The only test of whether a site may own its region's links**, so it reads
 * what the widget observed rather than which kind of site the volunteer chose. A
 * query-string address counts — a `?atlas=` link is one a visitor can share and
 * land on.
 */
export function supportsClassAddresses(record: EmbedMountObservation): boolean {
  return record.mode === 'inline' && record.urlWritable
}
