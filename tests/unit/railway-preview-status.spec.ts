import { describe, expect, it, vi } from 'vitest'

import {
  classifyStatuses,
  discoverPreview,
  fixtureError,
  HEALTH_ERRORS,
  pollFixture,
  pollHealth,
  servingVerdict,
  StatusFetchError,
  type CommitStatus,
  type PreviewStatus,
} from '../../scripts/railway-preview-status'

const HEAD_SHA = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
const EARLIER_SHA = 'ffffffffffffffffffffffffffffffffffffffff'

/**
 * Guards #661's fail-closed rule: a deploy reporting `success` while publishing
 * no host is a terminal misconfiguration, not a preview yet to appear — discovery
 * re-polled it for the full 12-minute budget, then skipped the smoke lane with
 * exit 0. Fixtures match live statuses on PR #700 (host) and PR #699 (bare).
 */

const READY: CommitStatus = {
  context: 'sahajcloud - SahajCloud',
  state: 'success',
  description: 'Success - sahajcloud-sahajcloud-pr-700.up.railway.app',
}
const UNPUBLISHED: CommitStatus = {
  context: 'sahajcloud - SahajCloud',
  state: 'success',
  description: 'Success',
}
const PENDING: CommitStatus = {
  context: 'sahajcloud - SahajCloud',
  state: 'pending',
  description: 'Railway is deploying the service',
}
const FAILED: CommitStatus = {
  context: 'sahajcloud - SahajCloud',
  state: 'error',
  description: 'Deployment cancelled',
}
// Railway's context is `<project> - <service>`, so a sibling service on the
// same project shares the project half. The discrimination rests on `includes`
// being case-sensitive: the project slug is `sahajcloud`, the service is
// `SahajCloud` — a case-insensitive match would claim the sibling's host.
const OTHER: CommitStatus = {
  context: 'sahajcloud - Mailpit',
  state: 'success',
  description: 'Success - mailpit-production-db88.up.railway.app',
}

describe('classifyStatuses', () => {
  it('reads a published host as ready', () => {
    expect(classifyStatuses([READY], 'SahajCloud')).toEqual({
      kind: 'ready',
      url: 'https://sahajcloud-sahajcloud-pr-700.up.railway.app',
      description: READY.description,
    })
  })

  it('reads success with no host as unpublished, not as pending', () => {
    expect(classifyStatuses([UNPUBLISHED], 'SahajCloud')).toEqual({
      kind: 'unpublished',
      description: 'Success',
    })
  })

  it('reads a deploy still running as pending', () => {
    expect(classifyStatuses([PENDING], 'SahajCloud').kind).toBe('pending')
  })

  it('reads failure and error as failed', () => {
    expect(classifyStatuses([FAILED], 'SahajCloud').kind).toBe('failed')
    expect(classifyStatuses([{ ...FAILED, state: 'failure' }], 'SahajCloud').kind).toBe('failed')
  })

  it('reads no matching context as absent, ignoring another service', () => {
    expect(classifyStatuses([OTHER], 'SahajCloud')).toEqual({ kind: 'absent' })
    expect(classifyStatuses([], 'SahajCloud')).toEqual({ kind: 'absent' })
  })

  it('takes the newest status per context, not the first success', () => {
    // GitHub returns statuses most-recent first, so a stale success behind
    // a newer pending must not be mistaken for the current state.
    expect(classifyStatuses([PENDING, READY], 'SahajCloud').kind).toBe('pending')
    expect(classifyStatuses([OTHER, UNPUBLISHED, READY], 'SahajCloud').kind).toBe('unpublished')
  })
})

/** Drive `discoverPreview` over a scripted sequence of poll results. */
function harness(pages: (CommitStatus[] | Error)[], timeoutMs = 12 * 60_000) {
  let clock = 0
  const sleep = vi.fn(async (ms: number) => {
    clock += ms
  })
  let call = 0
  const fetchStatuses = vi.fn(async () => {
    const page = pages[Math.min(call++, pages.length - 1)]
    if (page instanceof Error) throw page
    return page
  })
  return {
    sleep,
    fetchStatuses,
    run: () =>
      discoverPreview({
        fetchStatuses,
        contextMatch: 'SahajCloud',
        timeoutMs,
        pollIntervalMs: 15_000,
        sleep,
        now: () => clock,
        log: () => {},
      }),
  }
}

describe('discoverPreview', () => {
  it('returns unpublished on the first poll, without sleeping', async () => {
    // The #661 regression: 48 identical polls across 12m15s before a
    // silent skip. One poll, no sleep, and a terminal answer.
    const h = harness([[UNPUBLISHED]])
    await expect(h.run()).resolves.toEqual({ kind: 'unpublished', description: 'Success' })
    expect(h.fetchStatuses).toHaveBeenCalledTimes(1)
    expect(h.sleep).not.toHaveBeenCalled()
  })

  it('polls through pending and returns ready, sleeping only between polls', async () => {
    const h = harness([[PENDING], [READY]])
    const outcome = await h.run()
    expect(outcome).toMatchObject({
      kind: 'ready',
      url: 'https://sahajcloud-sahajcloud-pr-700.up.railway.app',
    })
    expect(h.sleep).toHaveBeenCalledTimes(1)
  })

  it('returns failed without sleeping', async () => {
    const h = harness([[FAILED]])
    expect((await h.run()).kind).toBe('failed')
    expect(h.sleep).not.toHaveBeenCalled()
  })

  it('retries a throwing fetch rather than giving up', async () => {
    const h = harness([new Error('GitHub statuses API: HTTP 502'), [READY]])
    expect((await h.run()).kind).toBe('ready')
    expect(h.fetchStatuses).toHaveBeenCalledTimes(2)
  })

  it('times out when no status ever appears, reporting what it last saw', async () => {
    const h = harness([[]], 45_000)
    const outcome = await h.run()
    expect(outcome).toEqual({
      kind: 'timeout',
      last: { kind: 'absent' } satisfies PreviewStatus,
      elapsedMs: 45_000,
      reads: 3,
      errors: 0,
    })
    expect(h.fetchStatuses).toHaveBeenCalledTimes(3)
  })

  it('separates "every read failed" from "no status appeared"', () => {
    // Polls that all fail are not evidence that no preview exists.
    // `reads: 0` is what lets the caller tell the two apart, so it can say
    // "unknown" rather than "absent". A statusless error stays retryable.
    const h = harness([new Error('GitHub statuses API: HTTP 502')], 45_000)
    return expect(h.run()).resolves.toMatchObject({
      kind: 'timeout',
      reads: 0,
      errors: 3,
      last: { kind: 'absent' },
    })
  })

  it.each([401, 403])('returns forbidden on HTTP %i, without sleeping', async (status) => {
    // A revoked `statuses: read` scope must not read as an absent preview —
    // that is #661's silent green through another door. GitHub will not
    // relent inside one run, so spending the full budget first buys
    // nothing and delays a red run by 12 minutes.
    const h = harness([new StatusFetchError(`GitHub statuses API: HTTP ${status}`, status)])
    await expect(h.run()).resolves.toEqual({
      kind: 'forbidden',
      status,
      message: `GitHub statuses API: HTTP ${status}`,
    })
    expect(h.fetchStatuses).toHaveBeenCalledTimes(1)
    expect(h.sleep).not.toHaveBeenCalled()
  })

  it('keeps retrying a transient status, so an incident does not fail the run', async () => {
    // The set is deliberately narrow: only what GitHub will still refuse on
    // the next poll is terminal. A 502 or a rate-limit spell must not turn
    // every open PR red.
    const h = harness([new StatusFetchError('GitHub statuses API: HTTP 502', 502), [READY]])
    expect((await h.run()).kind).toBe('ready')
    expect(h.fetchStatuses).toHaveBeenCalledTimes(2)
  })

  it('never sleeps past the deadline, so the budget is not overrun', async () => {
    // The last sleep gates no further poll. Unclamped it overran the
    // advertised budget by up to a full interval — 15s of dead CI clock.
    const h = harness([[]], 40_000)
    expect(await h.run()).toMatchObject({ kind: 'timeout', elapsedMs: 40_000 })
    expect(h.sleep.mock.calls.map(([ms]) => ms)).toEqual([15_000, 15_000, 10_000])
  })

  it('times out on a deploy that never leaves pending', async () => {
    const h = harness([[PENDING]], 30_000)
    const outcome = await h.run()
    expect(outcome).toMatchObject({ kind: 'timeout', last: { kind: 'pending' } })
  })
})

describe('servingVerdict', () => {
  const SHA = HEAD_SHA

  it('accepts the commit the PR head names', () => {
    expect(servingVerdict({ commit: SHA }, SHA)).toBe('serving')
  })

  it('accepts a short SHA from either side, since both are the same commit', () => {
    expect(servingVerdict({ commit: SHA.slice(0, 7) }, SHA)).toBe('serving')
    expect(servingVerdict({ commit: SHA }, SHA.slice(0, 7))).toBe('serving')
  })

  it('reports an earlier commit as behind, which is a wait rather than a failure', () => {
    // ⚠ The case the lane could not see at all: a preview pushed to twice in
    // quick succession answers `/api/health` from the previous build, so a
    // wait-for-health lane filled and tested the change before this one.
    expect(servingVerdict({ commit: EARLIER_SHA }, SHA)).toBe('behind')
  })

  it('reports a build whose health answer has no commit field as fieldless', () => {
    // #1122: folded into `unknown`, this sent a stale branch head to Railway.
    expect(servingVerdict({ status: 'ok' }, SHA)).toBe('fieldless')
  })

  it('reports a commit the build could not name as unknown', () => {
    expect(servingVerdict({ commit: 'unknown' }, SHA)).toBe('unknown')
    expect(servingVerdict({ commit: '' }, SHA)).toBe('unknown')
  })

  it('reports an answer that is not an object as unknown, not as a stale build', () => {
    expect(servingVerdict(null, SHA)).toBe('unknown')
    expect(servingVerdict('ok', SHA)).toBe('unknown')
    // An array has no `commit` key either, and `isRecord` admits it.
    expect(servingVerdict([], SHA)).toBe('unknown')
  })

  it('refuses an empty expectation rather than matching everything', () => {
    expect(servingVerdict({ commit: SHA }, '')).toBe('behind')
  })
})

describe('HEALTH_ERRORS', () => {
  it('sends an answer with no commit field to the base merge, never to Railway', () => {
    expect(HEALTH_ERRORS.fieldless).toMatch(/merge the base branch/i)
    expect(HEALTH_ERRORS.fieldless).not.toMatch(/RAILWAY_GIT_COMMIT_SHA/)
  })

  it('still names the unset variable for a build that carries the field', () => {
    expect(HEALTH_ERRORS.unknown).toMatch(/RAILWAY_GIT_COMMIT_SHA/)
  })

  it('annotates every outcome that is not serving', () => {
    // A missing one would fall through to a green smoke run on an unidentified build.
    expect(Object.keys(HEALTH_ERRORS).sort()).toEqual(['behind', 'fieldless', 'silent', 'unknown'])
  })
})

/** Drive `pollHealth` over a scripted sequence of health answers. */
function healthHarness(answers: unknown[], timeoutMs = 5 * 60_000) {
  let clock = 0
  const sleep = vi.fn(async (ms: number) => {
    clock += ms
  })
  let call = 0
  const fetchHealth = vi.fn(async () => {
    const answer = answers[Math.min(call++, answers.length - 1)]
    if (answer instanceof Error) throw answer
    return answer
  })
  return {
    sleep,
    fetchHealth,
    run: () =>
      pollHealth({
        fetchHealth,
        expectedSha: HEAD_SHA,
        timeoutMs,
        pollIntervalMs: 15_000,
        sleep,
        now: () => clock,
        log: () => {},
      }),
  }
}

describe('pollHealth', () => {
  it('returns serving on the first answer naming this head, without sleeping', async () => {
    const h = healthHarness([{ commit: HEAD_SHA }])
    await expect(h.run()).resolves.toBe('serving')
    expect(h.fetchHealth).toHaveBeenCalledTimes(1)
    expect(h.sleep).not.toHaveBeenCalled()
  })

  it('waits a fieldless answer out, because the previous build is what answers mid-deploy', async () => {
    // The false fail the terminal version would have produced: on a branch cut
    // before the `commit` field landed, the first poll after the remedial push
    // still comes from the old build, and failing there tells the developer to
    // merge the base they just merged.
    const h = healthHarness([{ status: 'ok' }, { commit: HEAD_SHA }])
    await expect(h.run()).resolves.toBe('serving')
    expect(h.fetchHealth).toHaveBeenCalledTimes(2)
  })

  it('returns unknown at once, since no later poll changes an unset variable', async () => {
    const h = healthHarness([{ commit: 'unknown' }])
    await expect(h.run()).resolves.toBe('unknown')
    expect(h.fetchHealth).toHaveBeenCalledTimes(1)
    expect(h.sleep).not.toHaveBeenCalled()
  })

  it.each([
    ['behind', { commit: EARLIER_SHA }],
    ['fieldless', { status: 'ok' }],
  ])('reports %s at the deadline, the last healthy verdict it saw', async (expected, answer) => {
    const h = healthHarness([answer], 45_000)
    await expect(h.run()).resolves.toBe(expected)
    expect(h.fetchHealth).toHaveBeenCalledTimes(3)
  })

  it('reports a preview that never answered as silent, not as behind', async () => {
    // Reported as behind, a preview that was down sent the reader to Railway's
    // deploy list for a build that had never started.
    const h = healthHarness([new Error('HTTP 502')], 45_000)
    await expect(h.run()).resolves.toBe('silent')
  })

  it('keeps the verdict of a preview that answered and then went down', async () => {
    const h = healthHarness([{ commit: EARLIER_SHA }, new Error('HTTP 502')], 45_000)
    await expect(h.run()).resolves.toBe('behind')
  })

  it('never sleeps past the deadline, so the health budget is not overrun', async () => {
    const h = healthHarness([{ commit: EARLIER_SHA }], 40_000)
    await expect(h.run()).resolves.toBe('behind')
    expect(h.sleep.mock.calls.map(([ms]) => ms)).toEqual([15_000, 15_000, 10_000])
  })
})

describe('pollFixture', () => {
  const run = (answers: unknown[]) => {
    let clock = 0
    let call = 0
    const fetchHealth = vi.fn(async () => {
      const answer = answers[Math.min(call++, answers.length - 1)]
      if (answer instanceof Error) throw answer
      return answer
    })
    const result = pollFixture({
      fetchHealth,
      expectedSha: HEAD_SHA,
      timeoutMs: 60_000,
      pollIntervalMs: 10_000,
      sleep: async (ms) => {
        clock += ms
      },
      now: () => clock,
      log: () => {},
    })
    return { result, outcome: result.then((r) => r.outcome), fetchHealth }
  }

  it('waits a load out until it ends', async () => {
    const h = run([
      { commit: HEAD_SHA, fixture: 'loading' },
      new Error('HTTP 502'),
      { commit: HEAD_SHA, fixture: 'loaded' },
    ])
    await expect(h.outcome).resolves.toBe('loaded')
    expect(h.fetchHealth).toHaveBeenCalledTimes(3)
  })

  it.each(['failed', 'off'] as const)('ends at once on %s', async (fixture) => {
    await expect(run([{ commit: HEAD_SHA, fixture }]).outcome).resolves.toBe(fixture)
  })

  it('names a load still running at the deadline, a build with no field, and silence apart', async () => {
    await expect(run([{ commit: HEAD_SHA, fixture: 'loading' }]).outcome).resolves.toBe('loading')
    await expect(run([{ commit: HEAD_SHA, status: 'ok' }]).outcome).resolves.toBe('fieldless')
    await expect(run([new Error('HTTP 502')]).outcome).resolves.toBe('silent')
  })

  // A boot that threw never leaves `loading`, so the deadline is the only way
  // out of it — and its row is the whole diagnosis. Returning none sent the
  // reader to a deploy log no cloud session can open (#1434).
  it('keeps the rows the last answer named, where the load never ends', async () => {
    const rows = [{ slug: 'payload-boot', id: null, message: 'connect ECONNREFUSED' }]
    const { outcome, refused } = await run([
      { commit: HEAD_SHA, fixture: 'loading', fixtureRefused: rows },
    ]).result

    expect(outcome).toBe('loading')
    expect(refused).toEqual(rows)
    expect(fixtureError('loading', refused)).toContain('payload-boot — connect ECONNREFUSED')
  })

  // Another build's rows describe another build's fixture, so they must not be
  // printed under an outcome this commit never answered.
  it('keeps no row from a build serving another commit', async () => {
    const { outcome, refused } = await run([
      {
        commit: EARLIER_SHA,
        fixture: 'loading',
        fixtureRefused: [{ slug: 'regions', id: 1, message: 'old' }],
      },
    ]).result

    expect(outcome).toBe('behind')
    expect(refused).toEqual([])
  })

  // The refused rows are what a session fired on this failure has to read
  // (#1368), and an ::error annotation ends at its first newline.
  it('carries every row a failed answer named, flattened and cut to one line', async () => {
    const longMessage = `Failed query: ${'x'.repeat(400)}`
    const rows = [
      { slug: 'regions', id: 1_002_001, message: 'The following field is invalid: isoCode' },
      { slug: 'images', id: 1_004_002, message: 'Refused\n  on two lines' },
      { slug: 'meditations', id: 1_015_001, message: longMessage },
      { slug: 'a\nslug', id: 1_026_001, message: 'refused' },
    ]
    const { outcome, refused } = await run([
      { commit: HEAD_SHA, fixture: 'failed', fixtureRefused: rows },
    ]).result
    expect(outcome).toBe('failed')
    expect(refused).toEqual(rows)

    const annotation = fixtureError('failed', refused)
    expect(annotation).toContain('regions 1002001 — The following field is invalid: isoCode')
    expect(annotation).toContain('images 1004002 — Refused on two lines')
    expect(annotation).toContain(`meditations 1015001 — ${longMessage.slice(0, 200)}`)
    expect(annotation).not.toContain(longMessage.slice(0, 201))
    // Every part of the line, a slug included — the cut messages are not the
    // only thing that can carry a newline into the annotation.
    expect(annotation).not.toContain('\n')
  })

  it('carries a refused global under its slug alone, where it has no id', async () => {
    const rows = [
      { slug: 'wm-web-config', id: null, message: 'The following field is invalid: Home' },
    ]
    const { refused } = await run([{ commit: HEAD_SHA, fixture: 'failed', fixtureRefused: rows }])
      .result
    expect(refused).toEqual(rows)
    expect(fixtureError('failed', refused)).toContain(
      'wm-web-config — The following field is invalid: Home',
    )
  })

  it('drops a malformed row, and still names the failure with none left', async () => {
    const { outcome, refused } = await run([
      {
        commit: HEAD_SHA,
        fixture: 'failed',
        fixtureRefused: [{ slug: 'regions' }, 'images 1004002', { id: 1_004_002 }],
      },
    ]).result
    expect(outcome).toBe('failed')
    // Printed, these read `regions NaN — undefined`, which sends the reader nowhere.
    expect(refused).toEqual([])
    const annotation = fixtureError('failed', refused)
    expect(annotation).toMatch(/fixture: failed/)
    expect(annotation).toMatch(/deploy log/)
    expect(annotation).not.toMatch(/Payload refused:/)
  })

  it('names the failure for an answer that carries no rows at all', async () => {
    const { refused } = await run([{ commit: HEAD_SHA, fixture: 'failed' }]).result
    expect(refused).toEqual([])
    expect(fixtureError('failed', refused)).toBe(fixtureError('failed', []))
  })

  // A replica still on the previous deploy reports that deploy's fixture as
  // `loaded`. Believing it greens the lane on rows this PR's links never open.
  it('refuses a terminal answer from another commit, and waits for the head one', async () => {
    await expect(run([{ commit: EARLIER_SHA, fixture: 'loaded' }]).outcome).resolves.toBe('behind')
    await expect(run([{ fixture: 'loaded' }]).outcome).resolves.toBe('behind')

    const h = run([
      { commit: EARLIER_SHA, fixture: 'loaded' },
      { commit: HEAD_SHA, fixture: 'loaded' },
    ])
    await expect(h.outcome).resolves.toBe('loaded')
    expect(h.fetchHealth).toHaveBeenCalledTimes(2)
  })
})
