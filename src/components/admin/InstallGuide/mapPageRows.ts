/**
 * "Your map pages" (sydevs/SahajAtlasWeb#667), as data: one row per language of every page the
 * map runs on (`mapPages`), the page chosen for it, and what the checks found there. Pure, so the
 * Install tab's card and the install model read one answer — the card draws it, and the model
 * counts its problems as search problems like any other step's.
 *
 * Nothing is typed in: a page is listed once the widget on it reports its language, and is used
 * once a check has loaded it. In the setup page's language the choice is the setup page itself,
 * so picking another rewrites the Atlas address; in any other it is stored per language
 * (`chosenPages`).
 */
import type { MapPage, MapPagesClient } from '@/lib/clients/mapPages'
import { chosenPages, mapPages } from '@/lib/clients/mapPages'
import { normalizeMountPath, sameMount } from '@/lib/clients/site'
import { CANONICAL_FAILURE_LIMIT } from '@/lib/clients/verification'
import { getLocaleLabel, isValidLocale } from '@/lib/locales'

export interface PageOption extends MapPage {
  /** `host + path` without the scheme, as a volunteer reads it. */
  address: string
  /**
   * Whether the volunteer may drop it: a page the check can no longer find, which is what one
   * taken off the site looks like. Never the setup page, which step 2's address changes.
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

/** One row per language, the setup page's first, or none while the setup page is the only page. */
export function mapPageRows(client: MapPagesClient): MapPageRow[] {
  const pages = mapPages(client)
  if (pages.length < 2) return []
  const chosen = chosenPages(client, pages)

  const byLocale = new Map<string, PageOption[]>()
  for (const page of pages) {
    const option: PageOption = {
      ...page,
      address: `${page.domain}${normalizeMountPath(page.mount)}`,
      removable: !page.setup && (page.health === 'failing' || page.health === 'stopped'),
    }
    byLocale.set(page.locale, [...(byLocale.get(page.locale) ?? []), option])
  }

  const name = (code: string) => (isValidLocale(code) ? getLocaleLabel(code) : code)
  return [...byLocale]
    .map(([locale, options]) => {
      // By address, so a pick that rewrites the setup page moves no option.
      options.sort((a, b) => a.address.localeCompare(b.address))
      const mount = chosen.get(locale)?.mount
      const selected = options.find((option) => sameMount(mount, option.mount)) ?? options[0]
      return {
        locale,
        name: name(locale),
        isDefault: options.some((o) => o.setup),
        options,
        selected,
      }
    })
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name))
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
