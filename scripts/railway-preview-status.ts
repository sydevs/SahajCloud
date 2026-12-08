/**
 * Decide what Railway's commit status says about a PR preview.
 *
 * Split out of `get-railway-preview-url.ts` so the decision is testable
 * without network, a clock, or a direct-run guard on the CI entrypoint.
 * That script keeps the environment, the two fetches and the exit codes.
 * This module classifies and polls, both for the Railway commit status and
 * for the preview's own health answer.
 *
 * The case that matters is `unpublished`: Railway reports `success` but
 * publishes no host. Discovery used to treat that as "not ready yet" and
 * re-read the identical status every 15s for 12 minutes, then skip the
 * smoke lane and exit 0 — so `Lint, Test & Smoke: pass` meant "unit +
 * integration passed" on every PR for weeks (#661). A deploy that
 * succeeds without a host is a missing Railway domain, not an absent
 * preview, and it is terminal on the first poll. Which domain, and what
 * clears it: RAILWAY_RUNBOOK.md.
 */

import type { FixtureRefusal } from '../src/fixture/gate'

import { stripNewlines } from '../src/lib/utilities/emailSafeText'
import { isRecord } from '../src/lib/utilities/isRecord'

export interface CommitStatus {
  context?: string
  state?: string
  description?: string
}

/**
 * A `fetchStatuses` rejection that carries GitHub's HTTP status.
 *
 * Without it every non-ok response collapses into one opaque `Error`, so a
 * permanent 401/403 is indistinguishable from a retryable 502 and costs the
 * full budget before anyone finds out.
 */
export class StatusFetchError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = 'StatusFetchError'
    this.status = status
  }
}

/** GitHub will not change its mind about these within one CI run. */
const PERMANENT_STATUSES = new Set([401, 403])

/** A Railway status that has stopped changing, or one that has not started. */
export type PreviewStatus =
  | { kind: 'absent' }
  | { kind: 'pending'; state: string; description: string }
  | { kind: 'failed'; state: string; description: string }
  | { kind: 'unpublished'; description: string }
  | { kind: 'ready'; url: string; description: string }

/** Terminal outcome of a discovery run. `timeout` carries what it last saw. */
export type PreviewOutcome =
  | Exclude<PreviewStatus, { kind: 'absent' } | { kind: 'pending' }>
  | { kind: 'forbidden'; status: number; message: string }
  | { kind: 'timeout'; last: PreviewStatus; elapsedMs: number; reads: number; errors: number }

const DOMAIN_RE = /([a-z0-9-]+\.(?:up\.)?railway\.app)/i

/**
 * Classify the current Railway status for `contextMatch`.
 *
 * GitHub returns statuses most-recent first, so the first context match is
 * the current one. Later entries are that context's own history.
 */
export function classifyStatuses(statuses: CommitStatus[], contextMatch: string): PreviewStatus {
  const match = statuses.find((s) => (s.context || '').includes(contextMatch))
  if (!match) return { kind: 'absent' }

  const state = match.state || 'unknown'
  const description = match.description || ''

  if (state === 'failure' || state === 'error') return { kind: 'failed', state, description }

  if (state === 'success') {
    const domain = description.match(DOMAIN_RE)
    return domain
      ? { kind: 'ready', url: `https://${domain[1]}`, description }
      : { kind: 'unpublished', description }
  }

  return { kind: 'pending', state, description }
}

export interface DiscoverDeps {
  fetchStatuses: () => Promise<CommitStatus[]>
  contextMatch: string
  timeoutMs: number
  pollIntervalMs: number
  sleep: (ms: number) => Promise<void>
  now: () => number
  log: (message: string) => void
}

/**
 * Poll until the status reaches a terminal state, or the deadline passes.
 *
 * Returns on the first `ready`, `failed` or `unpublished` without sleeping
 * again. A single commit status is immutable, and Railway writes state and
 * description together, so the status just read will never gain a host.
 * GitHub does let a context post a *later* status — `classifyStatuses`
 * exists to take the newest — so acting on the first `unpublished` is a
 * deliberate choice on #661, not an impossibility: one grace re-poll was
 * the alternative, and immediate was chosen. Revisit if a Railway deploy
 * is ever seen publishing its host in a second status.
 *
 * Two things bound the risk of that choice, and both are observations
 * rather than arguments. The evidence for `unpublished` is settled-state
 * only — #699 posted a bare `Success`, #700 posted one with a host — so
 * nobody has watched a pending→success transition attach a host late.
 * Against that: discovery starts about six minutes into the job, behind
 * lint, both typechecks and `pnpm test`, so any status it reads is already
 * minutes old. The window where a late second status could redden a
 * healthy PR is much narrower than the 15s poll interval suggests.
 *
 * A throwing fetch is logged and retried, and counted: polls that all fail
 * are not evidence that no preview exists. A 401 or 403 is the exception —
 * GitHub will not relent inside one run, so it returns `forbidden` at once
 * instead of spending the budget. Only the deadline yields `timeout`.
 */
export async function discoverPreview(deps: DiscoverDeps): Promise<PreviewOutcome> {
  const { fetchStatuses, contextMatch, timeoutMs, pollIntervalMs, sleep, now, log } = deps
  const start = now()
  const deadline = start + timeoutMs
  let last: PreviewStatus = { kind: 'absent' }
  let reads = 0
  let errors = 0

  while (now() < deadline) {
    let statuses: CommitStatus[] | null = null
    try {
      statuses = await fetchStatuses()
      reads++
    } catch (err) {
      errors++
      const message = (err as Error).message
      log(`status check: ${message}`)
      // Read the status structurally, so a plain `{ status }` rejection
      // works as well as a StatusFetchError across module boundaries.
      const status = (err as { status?: unknown }).status
      if (typeof status === 'number' && PERMANENT_STATUSES.has(status)) {
        return { kind: 'forbidden', status, message }
      }
    }

    if (statuses) {
      last = classifyStatuses(statuses, contextMatch)
      if (last.kind === 'absent') {
        log('no Railway preview status on the PR head commit yet...')
      } else {
        log(`railway status: ${last.kind} desc="${last.description}"`)
      }
      if (last.kind === 'ready' || last.kind === 'failed' || last.kind === 'unpublished') {
        return last
      }
    }

    // Never sleep past the deadline. The sleep after the last useful poll
    // gates nothing, and an unclamped one overruns the advertised budget
    // by up to a full interval.
    const remaining = deadline - now()
    if (remaining <= 0) break
    await sleep(Math.min(pollIntervalMs, remaining))
  }

  return { kind: 'timeout', last, elapsedMs: now() - start, reads, errors }
}

/** What a preview's `/api/health` answer says about which commit it serves. */
export type ServingVerdict = 'behind' | 'fieldless' | 'serving' | 'unknown'

/**
 * Whether the preview that answered is serving the commit CI is testing.
 *
 * ⚠ **Nothing else can tell.** `version` is `npm_package_version`, identical on
 * every commit, and Railway's commit status proves only that it *started* that
 * deploy — so CI used to fill and test whichever build happened to be up,
 * which on a PR pushed twice in quick succession is the one before.
 *
 * Neither unnamed answer is worth waiting out, and they have different causes.
 * `commit: 'unknown'` or `''` is `RAILWAY_GIT_COMMIT_SHA` going unset, which is
 * Railway's. **No `commit` key** is not: a 200 from the health route fills that
 * field unconditionally, so a build omitting it predates the field and wants the
 * base merged in. Folded together, the Railway wording sent #1122 to Railway.
 *
 * Compared by prefix, in the longer-first direction, because the two sides are
 * not guaranteed to be the same length — a short SHA from either is still an
 * answer about the same commit.
 */
export function servingVerdict(body: unknown, expectedSha: string): ServingVerdict {
  // A body that is no answer at all names no cause, so it must not claim a
  // stale build. An array is one of those: `isRecord` admits it, and without
  // this it would read as a build that predates the field.
  if (!isRecord(body) || Array.isArray(body)) return 'unknown'
  if (!('commit' in body)) return 'fieldless'

  const served = body.commit
  if (typeof served !== 'string' || served === '' || served === 'unknown') return 'unknown'

  const [longer, shorter] =
    served.length >= expectedSha.length ? [served, expectedSha] : [expectedSha, served]
  return shorter.length > 0 && longer.startsWith(shorter) ? 'serving' : 'behind'
}

/** A verdict, plus the host that answered nothing at all for the whole budget. */
export type HealthOutcome = ServingVerdict | 'silent'

/**
 * What CI prints for a health outcome that must not read as green.
 *
 * The wording is what failed in #1122, not the verdict: each string has to
 * send a reader to the one place that can fix its own outcome, and `fieldless`
 * is the one of the four that is nobody's fault on Railway.
 */
export const HEALTH_ERRORS: Record<Exclude<HealthOutcome, 'serving'>, string> = {
  unknown:
    '::error title=Railway preview does not report its commit::`/api/health` answered with ' +
    '`commit: unknown`, so which build is serving cannot be established. Railway injects ' +
    "`RAILWAY_GIT_COMMIT_SHA`; without it the preview cannot be filled or tested as this change's. " +
    'Re-running will not help.',
  fieldless:
    '::error title=Railway preview never named a commit::`/api/health` answered for the whole ' +
    'budget with no `commit` field at all, so the build serving it predates that field — usually ' +
    'a branch cut before the commit that added it. Merge the base branch into this one and push. ' +
    'Nothing on Railway needs fixing.',
  behind:
    '::error title=Railway preview never caught up::The preview answered but kept serving an ' +
    'earlier commit for the whole budget, so testing it would have reported on the previous ' +
    "push. Check the PR environment's deploy list in Railway.",
  silent:
    '::error title=Railway preview never answered::The deploy published a host, but nothing ' +
    'answered on it for the whole budget — so the preview is down rather than behind. Read ' +
    "the PR environment's deploy logs in Railway.",
}

export interface HealthDeps {
  /** Resolves the parsed `/api/health` body, and rejects on anything else. */
  fetchHealth: () => Promise<unknown>
  expectedSha: string
  timeoutMs: number
  pollIntervalMs: number
  sleep: (ms: number) => Promise<void>
  now: () => number
  log: (message: string) => void
}

/**
 * Poll until the preview serves `expectedSha`, or the deadline passes.
 *
 * ⚠ **Only `unknown` is terminal.** That build carries the field and found
 * the variable unset, which no further poll changes. `fieldless` is waited out
 * alongside `behind`, because the build still answering may be the previous
 * one — failing on the first such answer would reject the very push that
 * fixes it.
 *
 * ⚠ **At the deadline the last healthy verdict wins.** Which failure it was
 * decides what the error tells the reader to look at: reported as `behind`, a
 * preview that never answered at all sent them to Railway's deploy list for a
 * build that was down.
 */
export async function pollHealth(deps: HealthDeps): Promise<HealthOutcome> {
  const { fetchHealth, expectedSha, timeoutMs, pollIntervalMs, sleep, now, log } = deps
  const deadline = now() + timeoutMs
  let attempt = 0
  let lastHealthy: ServingVerdict | null = null

  while (now() < deadline) {
    attempt++
    try {
      const verdict = servingVerdict(await fetchHealth(), expectedSha)
      if (verdict === 'serving') {
        log(`preview serving ${expectedSha} after ${attempt} attempt(s)`)
        return 'serving'
      }
      if (verdict === 'unknown') return 'unknown'
      lastHealthy = verdict
      log(
        verdict === 'fieldless'
          ? `health attempt ${attempt}: healthy, but the build names no commit`
          : `health attempt ${attempt}: healthy, still on an earlier commit`,
      )
    } catch (err) {
      log(`health attempt ${attempt}: ${(err as Error).message}`)
    }

    // Clamped as `discoverPreview`'s is, and for the same reason: the sleep
    // after the last useful poll gates nothing, and an unclamped one overruns
    // the advertised budget by up to a full interval.
    const remaining = deadline - now()
    if (remaining <= 0) break
    await sleep(Math.min(pollIntervalMs, remaining))
  }

  return lastHealthy ?? 'silent'
}

/**
 * How the preview's fixture load ended, read off `/api/health` (#1168).
 *
 * `loaded` and `failed` are the load's own answers. `off` means the preview
 * decided not to load at all, which on a preview is a gate that went wrong, and
 * `fieldless` a build older than the field. `loading` at the deadline is a load
 * that never ended, `behind` a host that never answered as the head commit, and
 * `silent` one that never answered at all.
 */
export type FixtureOutcome =
  'behind' | 'failed' | 'fieldless' | 'loaded' | 'loading' | 'off' | 'silent'

const FIXTURE_ERRORS: Record<Exclude<FixtureOutcome, 'loaded'>, string> = {
  behind:
    '::error title=The preview never reported its fixture as this commit::`/api/health` answered ' +
    'for the whole budget from a build that is not this head commit, so its `fixture` word ' +
    "describes the previous deploy's rows. Check the PR environment's deploy list in Railway.",
  failed:
    '::error title=The preview fixture failed to load::`/api/health` reports `fixture: failed`. ' +
    'Fix the entry under `src/fixture/` and push. Where no row is named, read the deploy log: ' +
    'it carries each as `[fixture] <collection> <id> failed to load`, and a load that stopped ' +
    'before reporting as `[fixture] the load stopped`.',
  fieldless:
    '::error title=The preview reports no fixture::`/api/health` has no `fixture` field, so the ' +
    'build predates the boot-time fixture. Merge the base branch into this one and push.',
  loading:
    '::error title=The preview fixture never finished loading::`/api/health` still reports ' +
    '`fixture: loading` at the deadline. Read the deploy log for the `[fixture]` lines: a load ' +
    'that hangs is waiting on the database or its advisory lock.',
  off:
    '::error title=The preview did not load its fixture::`/api/health` reports `fixture: off`, ' +
    'so the loader decided this deploy is production or a test lane. Check `fixtureGate` ' +
    '(`src/fixture/gate.ts`) against the environment Railway gave this preview.',
  silent:
    '::error title=The preview stopped answering::`/api/health` answered nothing while the ' +
    "fixture loaded. Read the PR environment's deploy logs in Railway.",
}

/**
 * The annotation for an ending that is not `loaded`, naming the rows the answer
 * carried (#1368). An annotation ends at its first newline, so every message
 * is flattened onto this one line.
 */
export function fixtureError(
  outcome: Exclude<FixtureOutcome, 'loaded'>,
  refused: FixtureRefusal[],
): string {
  if (refused.length === 0) return FIXTURE_ERRORS[outcome]
  // shortcut: 200 characters a message, raise it when a cut hides a cause
  const rows = refused
    .map(
      ({ slug, id, message }) =>
        `${id == null ? slug : `${slug} ${id}`} — ${stripNewlines(message).slice(0, 200)}`,
    )
    .join('; ')
  return stripNewlines(`${FIXTURE_ERRORS[outcome]} Payload refused: ${rows}`)
}

const refusalsIn = (body: unknown): FixtureRefusal[] =>
  isRecord(body) && Array.isArray(body.fixtureRefused)
    ? body.fixtureRefused.filter(
        (row): row is FixtureRefusal =>
          isRecord(row) &&
          typeof row.slug === 'string' &&
          // A global carries `null`, having no id. An absent key is a
          // malformed row, which prints as `regions NaN` and sends the reader
          // nowhere, so the two are not the same answer.
          (row.id === null || typeof row.id === 'number') &&
          typeof row.message === 'string',
      )
    : []

export type FixtureDeps = HealthDeps

/**
 * Poll until the preview's fixture load ends, or the deadline passes.
 *
 * ⚠ **Every answer is re-checked against `expectedSha`**, as #1168 asks, and an
 * answer from any other build is waited out rather than believed. Discovery
 * pinned the head commit a step earlier, but a preview can answer from a
 * replica still serving the previous deploy — and that build reports `loaded`
 * about the *previous* fixture, so the lane would go green on rows the PR's
 * links do not open.
 */
export async function pollFixture(
  deps: FixtureDeps,
): Promise<{ outcome: FixtureOutcome; refused: FixtureRefusal[] }> {
  const { fetchHealth, expectedSha, timeoutMs, pollIntervalMs, sleep, now, log } = deps
  const deadline = now() + timeoutMs
  let attempt = 0
  let last: FixtureOutcome = 'silent'

  while (now() < deadline) {
    attempt++
    try {
      const body = await fetchHealth()
      const serving = servingVerdict(body, expectedSha) === 'serving'
      const fixture = isRecord(body) ? body.fixture : undefined
      if (serving && (fixture === 'loaded' || fixture === 'failed' || fixture === 'off')) {
        log(`fixture ${fixture} after ${attempt} attempt(s)`)
        return { outcome: fixture, refused: refusalsIn(body) }
      }
      last = !serving ? 'behind' : fixture === 'loading' ? 'loading' : 'fieldless'
      log(
        serving
          ? `fixture attempt ${attempt}: ${String(fixture ?? 'no field')}`
          : `fixture attempt ${attempt}: answered from another commit`,
      )
    } catch (err) {
      log(`fixture attempt ${attempt}: ${(err as Error).message}`)
    }
    const remaining = deadline - now()
    if (remaining <= 0) break
    await sleep(Math.min(pollIntervalMs, remaining))
  }

  return { outcome: last, refused: [] }
}
