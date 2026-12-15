import { mapPageKey } from '@/lib/clients/site'
import { CANONICAL_FAILURE_LIMIT, splitMountKey } from '@/lib/clients/verification'

/**
 * Move a service's split map-page storage into one record per page (#1396).
 *
 * Pure, so the migration's one SQL pass stays a loop and the conversion is testable without a
 * database.
 */

/**
 * The old `canonical.pages` entry, as the column held it before this ran.
 *
 * @public — read by `src/migrations/20261214_232452_merge_map_page_storage.ts`, a path
 * `knip.jsonc` holds out of the compile it analyses.
 */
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
interface LegacyMapPageStorage {
  domain?: null | string
  /** `site.page`, the atlas address's path on `domain`. */
  page?: null | string
  verification?: Record<string, unknown> | null
  pages?: Record<string, LegacyLanguagePage> | null
}

/**
 * The row's `canonical.pages` after the move, or `null` where it has nothing to move.
 *
 * The atlas address's record is `canonical.verification` verbatim; a row with no address keeps
 * none, since `primaryPageUrl` answers `null` for such a service too. Every other page's is
 * rebuilt around the snapshot the flatter shape implied.
 */
export function mergeMapPageStorage(
  row: LegacyMapPageStorage,
): Record<string, Record<string, unknown>> | null {
  const merged: Record<string, Record<string, unknown>> = {}

  for (const [key, page] of Object.entries(row.pages ?? {})) {
    const converted = convertLanguagePage(key, page)
    if (converted) merged[key] = converted
  }

  // ⚠ **The runtime's own key helper**, never a second spelling: a record filed under a key
  // `setupPageRecord` cannot resolve is a service that reads as never checked, which costs it
  // its region and its routing verdict.
  const setupKey = mapPageKey(row.domain, row.page)
  if (setupKey && row.verification) merged[setupKey] = row.verification

  return Object.keys(merged).length > 0 ? merged : null
}

/** One old language-page entry, as a record of the shape every page now takes. */
function convertLanguagePage(
  key: string,
  page: LegacyLanguagePage,
): Record<string, unknown> | null {
  const parts = splitMountKey(key)
  if (!parts) return null

  const at = page.verifiedAt ?? page.checkedAt
  // A page the old shape never placed carries no snapshot to keep, and so cannot be converted.
  if (!at) return null
  // A cleared `verifiedAt` meant the page had spent its budget; the snapshot is kept, as every
  // other stopped page keeps its last-good one.
  const stopped = page.verifiedAt == null
  const failureCount = stopped ? CANONICAL_FAILURE_LIMIT : (page.failureCount ?? 0)

  return {
    verified: {
      domain: parts.domain,
      mount: parts.mount,
      at,
      ...(page.locale ? { locale: page.locale } : {}),
      base: page.base ?? null,
      home: page.home ?? null,
    },
    failureCount,
    // No history invented: the ladder fills it from the next check.
    attempts: [],
    ...(page.routing ? { routingProbe: { at, verdict: page.routing, failedAttempts: 0 } } : {}),
  }
}
