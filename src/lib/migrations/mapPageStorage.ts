/**
 * Move a service's split map-page storage into one record per page (#1396).
 *
 * Until this ran, the atlas address's state lived in `canonical.verification` and every other
 * page's in `canonical.pages`, under a flatter shape with no ladder of its own. Both become one
 * `canonical.pages` entry per page, keyed as the checks key them: `https://{domain}{path}`.
 *
 * Pure, so the migration's one SQL pass stays a loop and the conversion is testable without a
 * database.
 */

/** The old `canonical.pages` entry, as the column held it before this ran. */
export interface LegacyLanguagePage {
  locale?: string
  routing?: 'query' | 'path'
  base?: null | string
  home?: null | string
  verifiedAt?: null | string
  checkedAt?: string
  failureCount?: number
}

/** What one `clients` row carries into the move. */
export interface LegacyMapPageStorage {
  domain?: null | string
  /** `site.page`, the atlas address's path on `domain`. */
  page?: null | string
  verification?: Record<string, unknown> | null
  pages?: Record<string, LegacyLanguagePage> | null
}

/** Consecutive definitive failures before a page stops counting — `CANONICAL_FAILURE_LIMIT`. */
const FAILURE_LIMIT = 3

/**
 * The row's `canonical.pages` after the move, or `null` where it has nothing to move.
 *
 * - **The atlas address's record is `canonical.verification` verbatim**, under the key its own
 *   address spells. A row with no domain or no page keeps none: there is no key to file it under,
 *   and `primaryPageUrl` answers `null` for such a service too.
 * - **Every other page's record is rebuilt around the snapshot the old shape implied.** `routing`
 *   becomes a `routingProbe` verdict, `base`/`home`/`locale` move onto `verified`, and
 *   `verifiedAt` becomes `verified.at`. A page whose `verifiedAt` was cleared had spent its
 *   budget, so it carries `failureCount` at the limit and keeps the snapshot as the last thing a
 *   check confirmed — which is how every other stopped page reads.
 * - **`widgetVersion` is left out**, because the old shape never recorded one. The column's schema
 *   makes it optional for exactly this.
 * - **`attempts` starts empty** rather than inventing a history the row never had. The ladder
 *   fills it from the next check.
 */
export function mergeMapPageStorage(
  row: LegacyMapPageStorage,
): Record<string, Record<string, unknown>> | null {
  const merged: Record<string, Record<string, unknown>> = {}

  for (const [key, page] of Object.entries(row.pages ?? {})) {
    const converted = convertLanguagePage(key, page)
    if (converted) merged[key] = converted
  }

  const host = row.domain?.trim().toLowerCase()
  const setupKey = host && row.page?.startsWith('/') ? `https://${host}${row.page}` : null
  if (setupKey && row.verification) merged[setupKey] = row.verification

  return Object.keys(merged).length > 0 ? merged : null
}

/** One old language-page entry, as a record of the shape every page now takes. */
function convertLanguagePage(
  key: string,
  page: LegacyLanguagePage,
): Record<string, unknown> | null {
  let parsed: URL
  try {
    parsed = new URL(key)
  } catch {
    return null
  }

  const at = page.verifiedAt ?? page.checkedAt
  // A page the old shape never placed carries no snapshot to keep, and so cannot be converted.
  if (!at) return null
  const stopped = page.verifiedAt == null
  const failureCount = stopped ? FAILURE_LIMIT : (page.failureCount ?? 0)

  return {
    verified: {
      domain: parsed.host,
      mount: `${parsed.pathname}${parsed.search}`,
      at,
      ...(page.locale ? { locale: page.locale } : {}),
      base: page.base ?? null,
      home: page.home ?? null,
    },
    failureCount,
    attempts: [],
    ...(page.routing ? { routingProbe: { at, verdict: page.routing, failedAttempts: 0 } } : {}),
  }
}
