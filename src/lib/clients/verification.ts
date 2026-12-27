/**
 * ⚠ **Keep this module free of heavy runtime imports.** The Install tab is a `'use client'`
 * component and reaches {@link splitMountKey} here through `@/lib/clients/site`, so a top-level
 * import lands in an admin browser chunk. That is why the `jsonSchema` call sits in `Clients.ts`:
 * declaring it here would ship `zod` to the browser to describe a shape only the server validates.
 */
import type { ClientMapPageRecord } from '@/payload-types'

/**
 * The `systemMeta.pages` contract — what the CMS itself has confirmed about one map page, and the
 * ladder that takes a repeatedly broken one out of service. Pure and side-effect free:
 * {@link nextVerificationState} is the whole state machine, so the three-strikes rule, the
 * `inconclusive` exemption and the backoff are unit-testable on their own.
 */

/** Definitive failures — the embed is genuinely not working. These count. */
export const VERIFICATION_FAILURE_REASONS = ['dns', 'http', 'marker-absent'] as const
type VerificationFailureReason = (typeof VERIFICATION_FAILURE_REASONS)[number]

/**
 * We learned nothing. These must **never** count toward {@link CANONICAL_FAILURE_LIMIT}.
 *
 * Our Cloudflare token lapsing, the browser provider erroring, or a customer's
 * bot protection refusing a headless load are all failures of *our* ability to
 * observe — not evidence the embed is broken. Counting them would auto-disable
 * working canonicals and change live public URLs for no reason.
 */
export const VERIFICATION_INCONCLUSIVE_REASONS = [
  'not-configured',
  'provider-error',
  'quota',
  'bot-challenge',
] as const
type VerificationInconclusiveReason = (typeof VERIFICATION_INCONCLUSIVE_REASONS)[number]

/**
 * What each post-install SEO check looks at (#1055). Each names a step the Install tab shows a
 * volunteer to redo — a failure naming none is a red light with no action behind it.
 *
 * `title`, `canonical`: the rendered value is the endpoint's, or the page's own where it answered
 * no canonical; fails where the router is not calling us, or discards `head`. `json-ld`: a
 * `ld+json` block carries the node the endpoint answered. `body`: the crawlable children are
 * present. `sitemap`: a published sitemap lists the sampled page, so it fails where the site was
 * never republished. `language`: the site's own pages are in the service's language setting, where
 * the host asks the CMS in it (`asksInSiteLanguage`) — marked on that picker, not on a step.
 */
export const SEO_CHECK_IDS = [
  'title',
  'canonical',
  'json-ld',
  'body',
  'sitemap',
  'language',
] as const
export type SeoCheckId = (typeof SEO_CHECK_IDS)[number]

/**
 * How one check came out.
 *
 * ⚠ **`skipped` is not `fail`, and conflating them is the whole hazard here.**
 * A page we could not fetch or a locale with no copy is no evidence the install
 * is wrong, and both are common mid-setup. Only `fail` is shown as a problem —
 * the split `inconclusive` makes for the mount ladder above.
 */
export const SEO_CHECK_STATUSES = ['pass', 'fail', 'skipped'] as const

/**
 * One page's stored record — one shape and one ladder for every page the map runs on, the service's
 * atlas address included (#1396). The const arrays above are spliced into `mapPageRecordSchema` in
 * `Clients.ts`, Payload generates `ClientMapPageRecord` from that schema's `title`, and these
 * aliases derive from it, so the arrays are the single source and this file cannot drift from the
 * column (#671). `verified` is null until the first success, the only thing a canonical URL may be
 * built from; `failureCount` counts consecutive *definitive* failures, reset to 0 by any success.
 *
 * ⚠ **`releasedAt` and `seo` reach only the atlas address's own record.** Region ownership and
 * the search checks are that page's alone (`seoCheckRun.ts`), so both stay absent on every other.
 */
export type MapPageRecord = ClientMapPageRecord

/**
 * What the verifier observed on the live page. Job-written, never typed by hand.
 *
 * **Why the server attests rather than the widget** (#633 follow-up): the report endpoint is
 * reachable by anyone holding a published key from an allowed origin, so a canonical URL shaped by
 * what a client *reported* could be reshaped by a forged report. A report only ever nominates a
 * candidate; this, written solely by the verification job from what it observed on the live page,
 * is what a canonical URL may be built from. ⚠ Bar its `locale`: a newer report names the page's
 * language (`checkedLocale` in `mapPages.ts`), which moves that page between the site's own languages.
 */
export type VerifiedEmbed = NonNullable<MapPageRecord['verified']>

/** One check's outcome on one page, off the generated type like its siblings. */
export type SeoCheckResult = NonNullable<MapPageRecord['seo']>['results'][number]

/** One attempt, newest first in {@link MapPageRecord.attempts}. */
type VerificationAttempt = MapPageRecord['attempts'][number]

/** Consecutive definitive failures before canonical ownership is switched off. */
export const CANONICAL_FAILURE_LIMIT = 3

/**
 * Has this service spent its failure budget?
 *
 * The ladder's own test, exported because the Install tab asks the same
 * question of a stored row: a released service keeps its last-good `verified`
 * snapshot on purpose, so reading that alone tells it the atlas is live.
 */
export function isAtFailureLimit(failureCount: number | null | undefined): boolean {
  return (failureCount ?? 0) >= CANONICAL_FAILURE_LIMIT
}

/**
 * Consecutive negative probes before a client on `path` is returned to `query`.
 *
 * **Its own constant and its own counter, never `failureCount`.** That one
 * becomes `disable` — canonical ownership switched off. A routing negative means the embed is *present and
 * publishing*, just in the uglier `?atlas=` shape, so it must never reach it.
 */
export const ROUTING_PROBE_FAILURE_LIMIT = 3

/** How many attempts are retained. The log shares a row — it cannot grow forever. */
export const MAX_VERIFICATION_ATTEMPTS = 10

/** Normal re-check interval once an embed is verified. */
const VERIFY_INTERVAL_MS = 24 * 60 * 60 * 1000

/** Retry sooner when we learned nothing — the fault is likely ours and transient. */
const VERIFY_INCONCLUSIVE_RETRY_MS = 60 * 60 * 1000

/**
 * What one routing probe concluded.
 *
 * The same three-way split as {@link VerificationResult}, for the same reason:
 * `negative` is evidence about the host's server, `inconclusive` means we could
 * not look and must change nothing.
 */
export interface RoutingProbeResult {
  status: 'positive' | 'negative' | 'inconclusive'
  detail?: string
}

/** What one verification run concluded. */
export type VerificationResult =
  | { status: 'verified'; embed: VerifiedEmbed }
  | { status: 'failed'; reason: VerificationFailureReason; detail?: string }
  | { status: 'inconclusive'; reason: VerificationInconclusiveReason; detail?: string }

/** The state a run produces, plus the two decisions its caller has to act on. */
export interface VerificationTransition {
  record: MapPageRecord
  /** When to look again. */
  nextVerifyAt: string
  /** True when this run exhausted the failure budget — disable. */
  disable: boolean
  /** True when that cost the service its region, which the digest then says. */
  released: boolean
}

export const EMPTY_PAGE_RECORD: MapPageRecord = {
  verified: null,
  failureCount: 0,
  attempts: [],
}

/**
 * Fold one run's result into the stored state: the whole ladder, in one pure function.
 *
 * **verified** snapshots and resets the counter. **failed** increments and reports `disable` on
 * the {@link CANONICAL_FAILURE_LIMIT}th in a row, backing off geometrically so a site down for a
 * week is not hit daily. **inconclusive** leaves counter and snapshot untouched. `verified` is
 * never cleared on failure, so the admin panel says what is now broken rather than going blank.
 *
 * ⚠ **A strike is the scheduled run's alone** (`countsStrikes`). A press of Check is an
 * observation, logged and retried like an inconclusive one, so pressing on a broken page cannot
 * run the budget down and release ownership early. Its success still resets the counter.
 */
export function nextVerificationState(args: {
  current: MapPageRecord | null | undefined
  result: VerificationResult
  now: Date
  /** `false` for a press of Check; see above. */
  countsStrikes?: boolean
  /** Whether the service holds its region now, so that a release can be told from nothing. */
  owned?: boolean
}): VerificationTransition {
  const { current, result, now, countsStrikes = true, owned = false } = args
  const previous = current ?? EMPTY_PAGE_RECORD
  const at = now.toISOString()

  const attempt: VerificationAttempt = {
    at,
    status: result.status,
    ...(result.status === 'verified' ? {} : { reason: result.reason }),
  }
  const attempts = [attempt, ...previous.attempts].slice(0, MAX_VERIFICATION_ATTEMPTS)

  if (result.status === 'inconclusive' || (result.status === 'failed' && !countsStrikes)) {
    return {
      record: { ...previous, attempts },
      nextVerifyAt: new Date(now.getTime() + VERIFY_INCONCLUSIVE_RETRY_MS).toISOString(),
      disable: false,
      released: false,
    }
  }

  if (result.status === 'verified') {
    // A success ends a release: the map is back, so nothing is missing any more.
    const { releasedAt: _released, ...kept } = previous
    return {
      // Spread `previous` first: `routingProbe` is a sibling this function does not
      // own, and a success must not clear the routing verdict beside it.
      record: { ...kept, verified: result.embed, failureCount: 0, attempts },
      nextVerifyAt: new Date(now.getTime() + VERIFY_INTERVAL_MS).toISOString(),
      disable: false,
      released: false,
    }
  }

  const failureCount = previous.failureCount + 1
  // Back off 1×, 2×, 4× the normal interval as failures accumulate, so a site
  // that has been down for days isn't probed on the same cadence as a healthy one.
  const backoff = VERIFY_INTERVAL_MS * 2 ** Math.min(failureCount - 1, 3)

  const disable = isAtFailureLimit(failureCount)
  const released = disable && owned

  return {
    record: { ...previous, failureCount, attempts, ...(released && { releasedAt: at }) },
    nextVerifyAt: new Date(now.getTime() + backoff).toISOString(),
    disable,
    released,
  }
}

/**
 * Fold one probe's result into the stored state, and hand back the whole verification so a caller
 * persists one object.
 *
 * **Asymmetric on purpose, because the failures are asymmetric.** A wrong `path` breaks every deep
 * link and puts 404s in the sitemap; a wrong `query` only produces uglier URLs that still work. So
 * **positive** promotes at once and resets the failed-attempt count, **negative** counts a failed
 * attempt and demotes only on the {@link ROUTING_PROBE_FAILURE_LIMIT}th in a row — capped there,
 * so a host gone for a month does not accumulate forever — and **inconclusive** changes nothing at
 * all, exactly as the mount ladder does.
 */
export function nextRoutingProbeState(args: {
  current: MapPageRecord | null | undefined
  result: RoutingProbeResult
  now: Date
}): MapPageRecord {
  const { current, result, now } = args
  const previous = current ?? EMPTY_PAGE_RECORD
  if (result.status === 'inconclusive') return previous

  const at = now.toISOString()
  if (result.status === 'positive') {
    return { ...previous, routingProbe: { at, verdict: 'path', failedAttempts: 0 } }
  }

  const failedAttempts = Math.min(
    (previous.routingProbe?.failedAttempts ?? 0) + 1,
    ROUTING_PROBE_FAILURE_LIMIT,
  )
  const verdict =
    failedAttempts >= ROUTING_PROBE_FAILURE_LIMIT
      ? 'query'
      : (previous.routingProbe?.verdict ?? 'query')
  return { ...previous, routingProbe: { at, verdict, failedAttempts } }
}

/** A failure's identity: the page **and** the check, two different things to fix. */
function seoFailureKey(result: Pick<SeoCheckResult, 'route' | 'check'>): string {
  return `${result.route}#${result.check}`
}

/**
 * Fold one SEO-check run into the stored state.
 *
 * ⚠ **This never touches `failureCount`, and must not.** That counter becomes
 * `disable`, which withdraws the public URLs, and a failing SEO check means the
 * embed is *present and publishing* — the category error `routingProbe` keeps
 * its own counter to avoid (#644).
 *
 * ⚠ **A `skipped` check keeps the failure it had**, as an `inconclusive` render
 * changes nothing: a fetch that timed out once is no evidence of a fix, and
 * dropping the failure would take the open item off the list for a night.
 */
export function nextSeoCheckState(args: {
  current: MapPageRecord | null | undefined
  results: SeoCheckResult[]
  now: Date
}): MapPageRecord {
  const { current, now } = args
  const previous = current ?? EMPTY_PAGE_RECORD

  const failedBefore = new Map(
    (previous.seo?.results ?? [])
      .filter((result) => result.status === 'fail')
      .map((result) => [seoFailureKey(result), result]),
  )
  const results = args.results.map((result) =>
    result.status === 'skipped' ? (failedBefore.get(seoFailureKey(result)) ?? result) : result,
  )

  // Spread `previous` first: `verified`, `failureCount` and `routingProbe` are
  // siblings this function does not own.
  return { ...previous, seo: { at: now.toISOString(), results } }
}

/**
 * **How to read the routing verdict:** `record?.routingProbe?.verdict ?? 'query'`, at the call
 * site, per page — no accessor wraps it, and there is no service-wide verdict. `path` only where
 * the probe has seen the host serve our atlas under the mount's own subtree; `query` otherwise,
 * what nearly every client publishes today and a perfectly good canonical (`canonicalUrl.ts`).
 */

/**
 * **No second answer may disagree with that verdict** (#644): the readiness marker's copy of the
 * widget's script parameter is never recorded on `verified`, and its report stays a report in
 * `systemMeta.embedMetadata`. Only `@/lib/atlas/canonicalUrl` composes a canonical URL, against
 * `atlas-url-contract.json`; a hand-composed one drops the slash `safeLoaderPath` needs (#644).
 */

/**
 * What every probe segment starts with.
 *
 * ⚠ **Exported because a host has to recognise it**: the Wix router answers a
 * probe path as the atlas root (#1055), and a second spelling there would break
 * the probe silently the day either side changed.
 */
export const PROBE_SEGMENT_PREFIX = 'sahaj-atlas-probe-'

/**
 * Split a mount key back into the host and the page path.
 *
 * The key is `origin + pathname` (`https://sahajayoga.nl/?p=123`), so the URL parser does the
 * work — `host` keeps a port if there is one, and `search` preserves the WordPress permalink the
 * report contract allows through. Shared because the Install tab matches reports with it and the
 * verifier builds its `VerifiedEmbed` from it; they must agree.
 */
export function splitMountKey(key: string): { domain: string; mount: string } | null {
  try {
    const url = new URL(key)
    return { domain: url.host, mount: `${url.pathname}${url.search}` }
  } catch {
    return null
  }
}
