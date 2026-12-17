#!/usr/bin/env node
/**
 * Find the Railway PR-preview URL for the current pull request. Wait until it is healthy, then
 * export it as PREVIEW_URL for the Playwright smoke specs.
 *
 * The Railway commit status's description carries a host only while the PR's own service holds a
 * Railway-provided domain. Without one it reads a bare `"Success"` — a missing domain, not an
 * absent preview, and reading it as one hid a dead smoke lane for weeks (#661). Which domain, and
 * what clears it: RAILWAY_RUNBOOK.md.
 *
 * Env: GITHUB_TOKEN with `statuses: read`, GITHUB_REPOSITORY, PR_HEAD_SHA (CI defaults),
 * STATUS_CONTEXT_MATCH (default "SahajCloud"), HEALTH_PATH (default "/api/health").
 */
import { appendFileSync } from 'node:fs'

import {
  discoverPreview,
  HEALTH_ERRORS,
  pollHealth,
  StatusFetchError,
  type CommitStatus,
} from './railway-preview-status'

const GH_TOKEN = process.env.GITHUB_TOKEN
const REPO = process.env.GITHUB_REPOSITORY
const SHA = process.env.PR_HEAD_SHA
const CONTEXT_MATCH = process.env.STATUS_CONTEXT_MATCH || 'SahajCloud'
const HEALTH_PATH = process.env.HEALTH_PATH || '/api/health'

const DISCOVER_TIMEOUT_MS = 12 * 60_000 // Railway build and deploy is slow
const HEALTH_TIMEOUT_MS = 5 * 60_000
const POLL_INTERVAL_MS = 15_000

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

/**
 * Railway posts a commit status on the PR's head commit whose description carries the public
 * host, as `"Success - sahajcloud-sahajcloud-pr-470.up.railway.app"`. That is the reliable
 * source: the GitHub Deployment's `environment_url` only points at the Railway dashboard, and a
 * Railway project token cannot read another environment's domains, so GITHUB_TOKEN suffices.
 */
async function fetchStatuses(): Promise<CommitStatus[]> {
  const res = await fetch(
    `https://api.github.com/repos/${REPO}/commits/${SHA}/statuses?per_page=100`,
    {
      headers: {
        Authorization: `Bearer ${GH_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'sahajcloud-preview-discovery',
      },
    },
  )
  if (!res.ok) throw new StatusFetchError(`GitHub statuses API: HTTP ${res.status}`, res.status)
  return (await res.json()) as CommitStatus[]
}

/**
 * Fetch and parse one `/api/health` answer.
 *
 * The poll reaches the Railway host on the one path the preview gate exempts,
 * so it still needs no credential. A non-ok response rejects, because an error
 * page is not an answer about any commit.
 */
async function fetchHealth(url: string): Promise<unknown> {
  const res = await fetch(`${url}${HEALTH_PATH}`, { signal: AbortSignal.timeout(10_000) })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

function exportUrl(url: string): void {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `preview_url=${url}\n`)
  if (url && process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `PREVIEW_URL=${url}\n`)
}

async function main(): Promise<void> {
  if (!GH_TOKEN || !REPO || !SHA) {
    console.error('Missing GITHUB_TOKEN / GITHUB_REPOSITORY / PR_HEAD_SHA — skipping discovery.')
    exportUrl('')
    return
  }

  const outcome = await discoverPreview({
    fetchStatuses,
    contextMatch: CONTEXT_MATCH,
    timeoutMs: DISCOVER_TIMEOUT_MS,
    pollIntervalMs: POLL_INTERVAL_MS,
    sleep,
    now: Date.now,
    log: console.error,
  })

  if (outcome.kind === 'unpublished') {
    // Fail closed, and do not restate the remediation here — the runbook owns it, and a copy in
    // this string is the one that goes stale. Two missing domains produce this status byte for byte,
    // and asserting one sent a reader to production while the gap was the PR environment's own
    // missing domain (#1230).
    console.error(
      '::error title=Railway preview has no URL::The Railway deploy succeeded but published no ' +
        'host, so the smoke lane has nothing to test. Either production lost its ' +
        'Railway-provided domain, or this PR environment alone has none. Compare the Railway ' +
        'status on another PR whose preview deployed around the same time: a host there means ' +
        'production is intact and only this environment lacks a domain. Re-running this job ' +
        'alone reads the same status, which Railway wrote at deploy time. What clears it ' +
        'differs by cause. Fix: RAILWAY_RUNBOOK.md, "CI & Preview Environments".',
    )
    exportUrl('')
    process.exit(1)
  }

  if (outcome.kind === 'forbidden') {
    // Never having looked is not evidence of absence: a revoked
    // `statuses: read` scope reads exactly like a PR with no preview
    // environment. GitHub will not relent inside one run, so this is
    // terminal on the first refusal rather than 12 minutes later.
    console.error(
      `::error title=Railway preview discovery was refused::GitHub refused the statuses read ` +
        `(${outcome.message}), so whether a preview exists is unknown. Check the workflow's ` +
        `\`statuses: read\` permission and GITHUB_TOKEN. Re-running will not help while the ` +
        `token lacks the scope.`,
    )
    exportUrl('')
    process.exit(1)
  }

  if (outcome.kind === 'failed') {
    console.error(`Railway preview deploy reported ${outcome.state} — skipping smoke.`)
    exportUrl('')
    return
  }

  if (outcome.kind === 'timeout') {
    const seconds = Math.round(outcome.elapsedMs / 1000)

    // Every read failed, so "no preview exists" would overstate what we know. The permanent
    // causes already exited above, leaving a transient statuses-API incident that outlasted the
    // deadline. That must not redden every open PR, so it warns and skips rather than failing.
    if (outcome.reads === 0) {
      console.error(
        `::warning title=Railway preview discovery could not read any status::All ` +
          `${outcome.errors} request(s) to the GitHub statuses API failed over ${seconds}s, so ` +
          `whether a preview exists was never established. Smoke is skipping on an unknown, ` +
          `not on an absent preview.`,
      )
      exportUrl('')
      return
    }

    console.error(
      outcome.last.kind === 'absent'
        ? `No Railway preview status appeared in ${seconds}s — skipping smoke.`
        : `Railway preview never left ${outcome.last.kind} in ${seconds}s — skipping smoke.`,
    )
    exportUrl('')
    return
  }

  console.error(`preview URL: ${outcome.url}`)
  const serving = await pollHealth({
    fetchHealth: () => fetchHealth(outcome.url),
    expectedSha: SHA,
    timeoutMs: HEALTH_TIMEOUT_MS,
    pollIntervalMs: POLL_INTERVAL_MS,
    sleep,
    now: Date.now,
    log: console.error,
  })
  if (serving !== 'serving') {
    console.error(HEALTH_ERRORS[serving])
    exportUrl('')
    process.exit(1)
  }
  exportUrl(outcome.url)
  console.log(outcome.url)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
