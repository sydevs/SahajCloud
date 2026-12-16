/**
 * Observed embed metadata for a white-label Atlas client (#633).
 *
 * The widget reports what it *observed* about the page it is installed on
 * rather than someone ticking a box in the admin: the hand-maintained legacy
 * `embed_type` was wrong in the field (`sahajayoga.at` was recorded as `script`
 * and in fact serves an `<iframe>`), so observation is the only trustworthy
 * source.
 *
 * Records are keyed by **origin + pathname**, so a site with several embeds
 * accumulates one record per mount instead of overwriting a single one. A JSON
 * column rather than a collection or indexed columns because nothing queries
 * it — the ownership resolver loads every client with `pagination: false`
 * (~31 rows) and filters in memory.
 *
 * ⚠ Revisit the JSON-column choice if the client count grows by an order of
 * magnitude.
 *
 * **One report says two things, so this module holds two stores** (#1414). The
 * mount is what the widget *observed*; `nominatedPages` below is what the host
 * page *named* — its own translations, pages nobody has opened yet. Both arrive
 * in one report body under one mount key, and both merge, cap and evict alike,
 * so they share {@link evictOldest} and {@link isRecentlySeen} rather than
 * keeping a second copy of each. Only the record shapes and the columns differ.
 *
 * ⚠ **A nomination must never reach `embedMetadata`**, and the five `required`
 * keys are not the whole reason. Two surfaces read that column as proof the
 * widget *ran*: `reportedMountsFor` (`./site.ts`) turns the Install tab's "not
 * installed yet" step green, and `loadOpenItems` turns `not-detected` into
 * `unconfirmed`. A named page landing there would make both say a page nobody
 * has visited is serving the map.
 *
 * Everything here is pure: `POST /api/clients/report`
 * (`../../collections/Clients/endpoints/report.ts`) is the only writer, and it
 * is a thin transport shell around {@link parseMountKey},
 * {@link mergeEmbedReport} and {@link mergeNominations}.
 */

import type { RoutingMode } from './canonical'
import type { JSONSchema4 } from 'json-schema'

import type { ClientNominatedPages } from '@/payload-types'

import { ROUTING_MODES } from './canonical'

/**
 * How the widget is embedded, as observed at runtime — `iframe` when it is
 * running inside a frame it did not itself create, `script` when it was
 * injected directly into the host document.
 */
// `inline` (not `component`/`script`) and `iframe` — the vocabulary the shipped
// widget sends. See `EmbedMode` in sydevs/SahajAtlasWeb `src/loader/detect.ts`;
// changing either side without the other 400s every report.
export const EMBED_MODES = ['inline', 'iframe'] as const

type EmbedMode = (typeof EMBED_MODES)[number]

/** What the widget observed about one mount, before it is timestamped. */
export interface EmbedMountObservation {
  /** How the widget is embedded on this page. */
  mode: EmbedMode
  /** Whether the widget is running in the top-level browsing context. */
  topLevel: boolean
  /** Whether the widget can write to the host page's URL (same-origin / History API). */
  urlWritable: boolean
  /** Whether a written URL parameter survived a reload of the host page. */
  paramPersisted: boolean
  /** How the widget encodes its state into that URL. */
  routing: RoutingMode
  /** The locale the widget runs in on this page, a SahajCloud locale code (sydevs/SahajAtlasWeb#667). */
  locale?: string
  /** The path router's prefix, `''` at the site root; `null` when not path-routing. */
  base?: string | null
  /** The home view the page's script names; `null` when it names none. */
  home?: string | null
}

/** One stored mount record — an observation plus when it was last reported. */
export interface EmbedMountRecord extends EmbedMountObservation {
  /** ISO 8601 timestamp of the most recent report for this mount. */
  lastSeen: string
}

/** The stored column: mount records keyed by `origin + pathname`. */
export type EmbedMetadata = Record<string, EmbedMountRecord>

/**
 * Upper bound on stored mounts per client. A forged report can invent keys on
 * the service's own domain — this caps what that costs us. Far above any real
 * site's embed count.
 *
 * A bound on *storage*, never on which mounts are knowable (#639): a client at
 * the cap still reports a new mount, evicting the least-recently-seen to make
 * room, so which 50 are held reflects what is currently live rather than what
 * arrived first. The primary page's report gets no protection: only fifty newer
 * pages can push it out, and its next page load reports it again.
 */
export const MAX_EMBED_MOUNTS = 50

/**
 * How long a mount record is considered fresh. A report that repeats an
 * identical observation inside this window is answered without a write, which
 * is what keeps the write path quiet: the widget reports on every page load
 * (sydevs/SahajAtlasWeb#153), so a repeat is the ordinary case rather than the
 * exception, and a page's traffic should not cost a row update per visit.
 */
export const EMBED_REPORT_REFRESH_MS = 6 * 60 * 60 * 1000

/** Bound on a mount key, so a forged report can't store an unbounded string. */
export const MAX_MOUNT_KEY_LENGTH = 512

/**
 * JSON Schema for the stored column, wired onto the `embedMetadata` field's
 * `jsonSchema`. Payload generates `Client['embedMetadata']` from this **and**
 * compiles it to a write-time validator, so a malformed record throws a
 * `ValidationError` instead of landing in the column.
 *
 * `additionalProperties` on the root is the record schema itself — the keys are
 * mount URLs, which no schema can enumerate. `additionalProperties: false` on
 * each record is the point: a writer that invents a key is rejected.
 */
export const embedMetadataJsonSchema: JSONSchema4 = {
  type: 'object',
  additionalProperties: {
    type: 'object',
    additionalProperties: false,
    required: ['mode', 'topLevel', 'urlWritable', 'paramPersisted', 'routing', 'lastSeen'],
    properties: {
      mode: { enum: [...EMBED_MODES] },
      topLevel: { type: 'boolean' },
      urlWritable: { type: 'boolean' },
      paramPersisted: { type: 'boolean' },
      routing: { enum: [...ROUTING_MODES] },
      locale: { type: 'string' },
      base: { type: ['string', 'null'] },
      home: { type: ['string', 'null'] },
      lastSeen: { type: 'string' },
    },
  },
}

/** The one query string a reported mount may carry — a WordPress default permalink. */
const WORDPRESS_PERMALINK_RE = /^\?p=\d+$/

/** Why a reported mount URL was refused. */
type MountKeyRejection =
  'invalid_url' | 'unsupported_scheme' | 'query_or_fragment' | 'credentials' | 'too_long'

export type MountKeyResult =
  { ok: true; key: string; host: string } | { ok: false; reason: MountKeyRejection }

/**
 * Validate and normalize a reported mount URL into its storage key.
 *
 * The widget strips the host page's query string and fragment before sending,
 * on the same grounds `hostPageUrl()` already does for Sentry — a host page's
 * query can carry session tokens and personal data we have no business
 * storing. This **re-checks** rather than trusting the client, and rejects
 * rather than silently truncating: a payload that still carries either means
 * the widget is misbehaving, and quietly cleaning it up would hide that.
 *
 * Returns the normalized `origin + pathname` key plus the bare `host`, which
 * the caller checks against the client's domain (`siteHosts`).
 */
export function parseMountKey(raw: string): MountKeyResult {
  if (raw.length > MAX_MOUNT_KEY_LENGTH) return { ok: false, reason: 'too_long' }

  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, reason: 'invalid_url' }
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, reason: 'unsupported_scheme' }
  }
  // A WordPress site on default permalinks has no other way to name its page:
  // every post is `/?p=<id>`, so discarding the query would collapse the whole
  // site onto one mount and leave the canonical page unnameable. `?p=<digits>`
  // is a post id, not seeker input — every other query string is still refused,
  // `?p=123&utm_source=…` included.
  const permalink = WORDPRESS_PERMALINK_RE.test(url.search) ? url.search : ''
  if ((url.search && !permalink) || url.hash) {
    return { ok: false, reason: 'query_or_fragment' }
  }
  if (url.username || url.password) return { ok: false, reason: 'credentials' }

  // `url.origin` drops a default port and lowercases the host; `url.pathname`
  // is percent-normalized. Two spellings of one page therefore share a key.
  return { ok: true, key: `${url.origin}${url.pathname}${permalink}`, host: url.hostname }
}

function isEmbedMountRecord(value: unknown): value is EmbedMountRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return (
    EMBED_MODES.includes(record.mode as EmbedMode) &&
    typeof record.topLevel === 'boolean' &&
    typeof record.urlWritable === 'boolean' &&
    typeof record.paramPersisted === 'boolean' &&
    ROUTING_MODES.includes(record.routing as RoutingMode) &&
    // Parseable, not merely a string: `lastSeen` is the eviction sort key, and
    // an unparseable stamp would make that comparator return NaN — which is not
    // "sorts last", it corrupts the ordering of the whole array. Rejecting it
    // here means the corrupt record is dropped and repaired on the next write,
    // which is what this layer already promises for every other field.
    typeof record.lastSeen === 'string' &&
    !Number.isNaN(Date.parse(record.lastSeen)) &&
    (record.locale === undefined || typeof record.locale === 'string') &&
    (record.base === undefined || record.base === null || typeof record.base === 'string') &&
    (record.home === undefined || record.home === null || typeof record.home === 'string')
  )
}

/**
 * Narrow the stored column to well-formed records, reporting how many were
 * dropped.
 *
 * The field's JSON Schema rejects a malformed *write*, which is exactly why
 * reads have to be defensive: one bad sibling record — a row written before the
 * schema shipped, or a hand-edit — would make every later report fail
 * validation and the endpoint would 500 forever. Dropping it keeps the endpoint
 * answering.
 *
 * ⚠ **It does not repair the column**, though `dropped` reads as though it does.
 * The write is `(col || $1) - $2`, and a dropped key is in neither argument, so
 * it survives and every later report counts it again. Deleting it would mean
 * naming it in `$2`; until something does, `dropped` only forces a write.
 */
export function sanitizeEmbedMetadata(stored: unknown): {
  metadata: EmbedMetadata
  dropped: number
} {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) {
    return { metadata: {}, dropped: 0 }
  }

  const metadata: EmbedMetadata = {}
  let dropped = 0
  for (const [key, value] of Object.entries(stored)) {
    if (isEmbedMountRecord(value)) {
      metadata[key] = value
    } else {
      dropped++
    }
  }
  return { metadata, dropped }
}

function sameObservation(record: EmbedMountRecord, observation: EmbedMountObservation): boolean {
  return (
    record.mode === observation.mode &&
    record.topLevel === observation.topLevel &&
    record.urlWritable === observation.urlWritable &&
    record.paramPersisted === observation.paramPersisted &&
    record.routing === observation.routing &&
    record.locale === observation.locale &&
    (record.base ?? null) === (observation.base ?? null) &&
    (record.home ?? null) === (observation.home ?? null)
  )
}

/**
 * True when `lastSeen` is within {@link EMBED_REPORT_REFRESH_MS} of `at`.
 * Compared as an absolute difference so a clock running ahead on either side
 * doesn't turn every report into a write. An unparseable stamp is not fresh.
 */
function isRecentlySeen(lastSeen: string, at: string): boolean {
  const seenMs = Date.parse(lastSeen)
  const atMs = Date.parse(at)
  if (Number.isNaN(seenMs) || Number.isNaN(atMs)) return false
  return Math.abs(atMs - seenMs) <= EMBED_REPORT_REFRESH_MS
}

/**
 * Drop least-recently-seen records until at most `cap` remain, sparing `keep` —
 * the keys this write came to make, which a clock running behind would
 * otherwise make look oldest, deleting the very write we came to make.
 *
 * Evicts the whole overflow, not one record: one written before the cap existed
 * can start out above it.
 *
 * The comparator can't see a NaN: every record here has been through its store's
 * own sanitize, which rejects an unparseable `lastSeen`, and the ones this pass
 * added were stamped from the caller's clock. **Equal stamps are broken by key**,
 * because one report stamps every page it names with one instant — so without it
 * which of twenty nominations the cap drops would be arbitrary.
 */
function evictOldest<T extends { lastSeen: string }>(
  records: Record<string, T>,
  args: { cap: number; keep: readonly string[] },
): string[] {
  const keys = Object.keys(records)
  if (keys.length <= args.cap) return []

  const evicted = keys
    .filter((key) => !args.keep.includes(key))
    .sort(
      (a, b) =>
        Date.parse(records[a].lastSeen) - Date.parse(records[b].lastSeen) || a.localeCompare(b),
    )
    .slice(0, keys.length - args.cap)

  for (const key of evicted) delete records[key]
  return evicted
}

export interface MergeEmbedReportArgs {
  /** The column as read back — untrusted, possibly malformed. */
  stored: unknown
  /** Normalized mount key from {@link parseMountKey}. */
  key: string
  observation: EmbedMountObservation
  /** ISO timestamp to stamp as `lastSeen`. */
  at: string
}

export interface MergeEmbedReportResult {
  metadata: EmbedMetadata
  /**
   * `false` when the stored record already says exactly this and was seen
   * recently — the caller answers without touching the database.
   */
  changed: boolean
  /** Keys dropped by the {@link MAX_EMBED_MOUNTS} cap. */
  evicted: string[]
}

/**
 * Merge one report into the keyed record set. Merges — never replaces — so two
 * reports from different pages of one site produce two keys.
 */
export function mergeEmbedReport(args: MergeEmbedReportArgs): MergeEmbedReportResult {
  const { stored, key, observation, at } = args
  const { metadata: current, dropped } = sanitizeEmbedMetadata(stored)
  const existing = current[key]

  // Nothing new to say, and nothing malformed to repair.
  if (
    dropped === 0 &&
    existing !== undefined &&
    sameObservation(existing, observation) &&
    isRecentlySeen(existing.lastSeen, at)
  ) {
    return { metadata: current, changed: false, evicted: [] }
  }

  const metadata: EmbedMetadata = { ...current, [key]: { ...observation, lastSeen: at } }
  return {
    metadata,
    changed: true,
    evicted: evictOldest(metadata, { cap: MAX_EMBED_MOUNTS, keep: [key] }),
  }
}

// ── Nominated pages: what the host page named, rather than what the widget saw ──

/** Local shorthand: the `nominatedPages` column's own shape, named throughout below. */
type NominatedPages = NonNullable<ClientNominatedPages>

/**
 * Upper bound on stored nominations per service. A forged report can name keys
 * on the service's own domain, and this caps what that costs us — far above the
 * languages any real site publishes in. A bound on *storage*, never on which
 * pages are nameable: at the cap a fresh nomination still lands, evicting the
 * least recently named, exactly as {@link MAX_EMBED_MOUNTS} does for a mount.
 *
 * `MAX_REPORT_ALTERNATES` — how many one report may name — is this constant, so a single report
 * can never evict names it is not itself replacing.
 */
export const MAX_NOMINATED_PAGES = 20

/**
 * The column as an object, or an empty one.
 *
 * **No per-record narrowing, unlike {@link sanitizeEmbedMetadata}.** That one
 * answers rows written before its schema shipped; this column is created with
 * its schema, the report endpoint builds every record itself and stamps
 * `lastSeen` from its own clock, and the field is `readOnly` on the
 * admin-locked Diagnostics tab — so the only other door, an admin PATCH, runs
 * the field's own Ajv validator. There is no path that writes a malformed
 * record, so there is nothing to drop. The shape is still checked, because a
 * non-object here would spread into {@link evictOldest}'s comparator.
 */
function storedNominations(stored: unknown): NominatedPages {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return {}
  return stored as NominatedPages
}

export interface MergeNominationsResult {
  pages: NominatedPages
  /**
   * `false` when every named page is already stored in the same language and was
   * named recently — the caller answers without touching the database. The widget
   * reports on every page load and names the same translations each time, so this
   * is the path nearly every request takes.
   */
  changed: boolean
  /** Keys dropped by the {@link MAX_NOMINATED_PAGES} cap. */
  evicted: string[]
}

/**
 * Merge the pages one report named into the keyed record set. Merges — never
 * replaces — so a second page of the same site naming a different set adds to it,
 * and a page the site stops naming ages out under the cap rather than vanishing
 * on the next report from elsewhere on the site.
 */
export function mergeNominations(args: {
  /** The column as read back — untrusted, possibly malformed. */
  stored: unknown
  /** The pages this report named, each address already through {@link parseMountKey}. */
  entries: readonly { key: string; locale: string }[]
  /** ISO timestamp to stamp as `lastSeen`. */
  at: string
}): MergeNominationsResult {
  const { stored, entries, at } = args
  const current = storedNominations(stored)

  const stale = entries.filter((entry) => {
    const existing = current[entry.key]
    return !existing || existing.locale !== entry.locale || !isRecentlySeen(existing.lastSeen, at)
  })
  if (stale.length === 0) return { pages: current, changed: false, evicted: [] }

  const pages: NominatedPages = { ...current }
  for (const entry of stale) pages[entry.key] = { locale: entry.locale, lastSeen: at }
  return {
    pages,
    changed: true,
    // Every key this report named is spared, not only the ones rewritten: one
    // named again inside the refresh window is as live as the rest.
    evicted: evictOldest(pages, {
      cap: MAX_NOMINATED_PAGES,
      keep: entries.map((entry) => entry.key),
    }),
  }
}
