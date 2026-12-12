/**
 * "Your map pages" (sydevs/SahajAtlasWeb#667), as data: every page the map runs on, one row per
 * language, the page chosen for it, and what the checks found there. Pure, so the Install tab's
 * card and the install model read one answer — the card draws it, and the model counts its
 * problems as search problems like any other step's.
 *
 * Nothing is typed in: a page is listed once the widget on it reports its language, and is used
 * once the overnight check has loaded it. In the site's default language the choice is the setup
 * page itself, so picking another rewrites the Atlas address; in any other it is stored per
 * language, may name an unchecked page, and counts once that page is verified
 * (`countingLanguagePages`).
 */
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import { countingLanguagePages, languagePageCandidates } from '@/lib/clients/languagePages'
import type { SiteFields } from '@/lib/clients/site'
import { isPrimaryPage, normalizeMountPath, sameMount, siteHosts } from '@/lib/clients/site'
import type { CanonicalVerification } from '@/lib/clients/verification'
import { CANONICAL_FAILURE_LIMIT, splitMountKey } from '@/lib/clients/verification'
import { getLocaleLabel, isValidLocale, localeForLanguage } from '@/lib/locales'
import type { ClientLanguagePageChoices, ClientLanguagePages } from '@/payload-types'
import { normalizeHost } from '@/plugins/usage/originEnforcement'

/**
 * What the checks know about one page.
 *
 * - `live` — the last check found the map, and the page is used.
 * - `query-only` — live, but its host does not serve the addresses below it, so class links on
 *   it end in `?atlas=…` — what the setup page's "Give every class its own address" step fails on.
 * - `failing` — verified once, but the map was missing at the last check. Still used until
 *   {@link CANONICAL_FAILURE_LIMIT} checks in a row fail.
 * - `stopped` — that many failed, so it is no longer used.
 * - `unchecked` — reported by the widget, not yet loaded by a check.
 */
export type PageHealth = 'live' | 'query-only' | 'failing' | 'stopped' | 'unchecked'

export interface PageOption {
  key: string
  mount: string
  /** `origin + path` without the scheme, as a volunteer reads it. */
  address: string
  health: PageHealth
  failureCount: number
  /**
   * Whether the volunteer may drop it, from the status of its row while it is selected: a page the
   * check can no longer find, which is what one taken off the site looks like. Never the setup
   * page, which step 2's address changes.
   */
  removable: boolean
}

export interface MapPageRow {
  locale: string
  /** The language's name, in English as the admin speaks it. */
  name: string
  isDefault: boolean
  options: PageOption[]
  selected: PageOption
}

export interface MapPagesInput {
  pages: ClientLanguagePages | null | undefined
  choices: ClientLanguagePageChoices | null | undefined
  site: SiteFields | null | undefined
  language: string | null | undefined
  embedMetadata: EmbedMetadata | null | undefined
  verification: CanonicalVerification | null | undefined
}

type Offered = Omit<PageOption, 'address' | 'removable'>

const addressOf = (key: string) => {
  const parts = splitMountKey(key)
  return parts ? `${parts.domain}${normalizeMountPath(parts.mount)}` : key
}

/** One row per language, the default first, or none while the setup page is the only page. */
export function mapPageRows(input: MapPagesInput): MapPageRow[] {
  const { pages, choices, site, language, embedMetadata, verification } = input
  const hosts = siteHosts(site?.domain)
  const main = localeForLanguage(language)
  const counting = countingLanguagePages({ pages, choices, site, primaryLanguage: language })

  const options = new Map<string, PageOption[]>()
  const offer = (locale: string, option: Offered, setup = false) =>
    options.set(locale, [
      ...(options.get(locale) ?? []),
      {
        ...option,
        address: addressOf(option.key),
        removable: !setup && (option.health === 'failing' || option.health === 'stopped'),
      },
    ])

  if (site?.domain && site.page) {
    // The setup page's own health is the install check's, so it reads `verification` rather than
    // a stored page record — and only while that check was of this very page.
    const verified = verification?.verified
    const checked =
      !!verified &&
      normalizeHost(verified.domain) === normalizeHost(site.domain) &&
      sameMount(verified.mount, site.page)
    const failureCount = checked ? (verification?.failureCount ?? 0) : 0
    offer(
      main,
      {
        key: `https://${site.domain}${site.page}`,
        mount: site.page,
        failureCount,
        health: health({
          verified: checked ? failureCount < CANONICAL_FAILURE_LIMIT : null,
          failureCount,
          queryOnly: !!verified?.base && verification?.routingProbe?.verdict === 'query',
        }),
      },
      true,
    )
  }
  for (const [key, page] of Object.entries(pages ?? {})) {
    const parts = splitMountKey(key)
    if (!parts || !page.locale || !hosts.includes(normalizeHost(parts.domain) ?? '')) continue
    if (isPrimaryPage(site, parts.domain, parts.mount)) continue
    const failureCount = page.failureCount ?? 0
    offer(page.locale, {
      key,
      mount: parts.mount,
      failureCount,
      health: health({
        verified: !!page.verifiedAt,
        failureCount,
        queryOnly: typeof page.base === 'string' && page.routing === 'query',
      }),
    })
  }
  for (const key of languagePageCandidates({
    embedMetadata,
    pages,
    choices,
    site,
    primaryLanguage: language,
  })) {
    const locale = embedMetadata?.[key]?.locale
    const parts = splitMountKey(key)
    if (!locale || !parts || pages?.[key]) continue
    offer(locale, { key, mount: parts.mount, health: 'unchecked', failureCount: 0 })
  }
  if ([...options.values()].flat().length < 2) return []

  const name = (code: string) => (isValidLocale(code) ? getLocaleLabel(code) : code)
  return [...options.keys()]
    .sort((a, b) => Number(b === main) - Number(a === main) || name(a).localeCompare(name(b)))
    .map((locale) => {
      // By address, so a pick that rewrites the setup page moves no option.
      const list = options.get(locale)!.sort((a, b) => a.address.localeCompare(b.address))
      const isDefault = locale === main
      const mount = isDefault
        ? site?.page
        : (choices?.[locale] ?? counting.get(locale)?.mount ?? list[0].mount)
      const selected = list.find((option) => sameMount(mount, option.mount)) ?? list[0]
      return { locale, name: name(locale), isDefault, options: list, selected }
    })
}

/**
 * The ladder every page climbs, stored or the setup page's own: `verified` is `null` while no
 * check has looked at it yet, and `false` once one has given up on it.
 */
function health(args: {
  verified: boolean | null
  failureCount: number
  queryOnly: boolean
}): PageHealth {
  if (args.verified === null) return 'unchecked'
  if (!args.verified) return 'stopped'
  if (args.failureCount > 0) return 'failing'
  return args.queryOnly ? 'query-only' : 'live'
}

/** What the status column says about a row's selected page: a word, its tone, and a note. */
export function pageStatus(row: MapPageRow): {
  word: string
  tone: 'pass' | 'warning' | 'fail' | 'quiet'
  note: string
} {
  const { selected, isDefault } = row
  switch (selected.health) {
    case 'live':
      return { word: 'Live', tone: 'pass', note: 'Search engines get this page.' }
    case 'query-only':
      return {
        word: 'Class links not served',
        tone: 'warning',
        note: `Class links here end in ?atlas=…, because your site doesn’t serve the addresses below ${normalizeMountPath(selected.mount)}.`,
      }
    case 'failing':
      return {
        word: `Check failed (${selected.failureCount} of ${CANONICAL_FAILURE_LIMIT})`,
        tone: 'warning',
        note: 'The map wasn’t found here at the last check.',
      }
    case 'stopped':
      return {
        word: 'Not in use',
        tone: 'fail',
        note: `After ${CANONICAL_FAILURE_LIMIT} attempts we cannot find the map here.`,
      }
    case 'unchecked':
      return {
        word: 'Pending',
        tone: 'quiet',
        note: isDefault
          ? 'We’ll automatically check it tonight — press “Check my site” to check it now.'
          : 'We’ll automatically check it tonight.',
      }
  }
}

/**
 * The card's light, and one message per row whose selected page needs the volunteer, in row
 * order — both keyed on the status column's own tone, so the light and the lines the install
 * counts among its search problems cannot disagree with the word beside each row. A pending page
 * is neither a problem nor a pass: tonight's check answers it without the volunteer.
 */
export function mapPagesVerdict(rows: MapPageRow[]): {
  state: 'pass' | 'fail' | 'unknown'
  problems: string[]
} {
  const statuses = rows.map((row) => ({ row, ...pageStatus(row) }))
  const problems = statuses
    .filter(({ tone }) => tone === 'warning' || tone === 'fail')
    .map(({ note, row }) => `${row.name}, ${row.selected.address}: ${note}`)
  if (problems.length > 0) return { state: 'fail', problems }
  const every = statuses.every(({ tone }) => tone === 'pass')
  return { state: every ? 'pass' : 'unknown', problems }
}
