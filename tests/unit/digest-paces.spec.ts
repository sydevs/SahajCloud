import { describe, expect, it } from 'vitest'

import { isDue, windowStart } from '@/jobs/Digests/buildDigest'

const MONDAY = new Date('2026-11-02T07:00:00Z')
const DAY_MS = 24 * 60 * 60 * 1000

/** Due for a section that last went out at `watermark`. */
const due = (pace: string, now: string, watermark: null | string = null) =>
  isDue(pace, new Date(now), watermark)

describe('digest paces', () => {
  it('never sends Immediate, Never or a pace nothing declares', () => {
    for (const pace of ['Immediate', 'Never', 'Fortnightly'])
      expect(due(pace, '2026-11-02T07:00:00Z')).toBe(false)
  })

  it.each([
    ['Daily', '2026-11-02T07:00:00Z', '2026-11-01T07:00:00Z'],
    ['Weekly', '2026-11-02T07:00:00Z', '2026-10-26T07:00:00Z'],
    ['Monthly', '2026-12-01T07:00:00Z', '2026-11-01T07:00:00Z'],
  ])('sends %s on its anchor, and not again in the same period', (pace, anchor, last) => {
    expect(due(pace, anchor, last)).toBe(true)
    expect(due(pace, anchor, anchor)).toBe(false)
  })

  it('keeps a missed Weekly or Monthly send due until it goes out', () => {
    expect(due('Weekly', '2026-11-08T07:00:00Z', '2026-10-26T07:00:00Z')).toBe(true)
    expect(due('Weekly', '2026-11-08T07:00:00Z', '2026-11-05T07:00:00Z')).toBe(false)
    expect(due('Monthly', '2026-12-12T07:00:00Z', '2026-11-01T07:00:00Z')).toBe(true)
    // Sent late last month, and still on time this one.
    expect(due('Monthly', '2026-12-01T07:00:00Z', '2026-11-12T07:00:00Z')).toBe(true)
  })

  it.each(['Daily', 'Weekly', 'Monthly'])('sends a first %s section the next morning', (pace) => {
    expect(due(pace, '2026-12-05T07:00:00Z')).toBe(true)
  })

  it('trusts a watermark inside two periods, so a late or missed run drops nothing', () => {
    const lastMonth = new Date(MONDAY.getTime() - 31 * DAY_MS).toISOString()
    expect(windowStart(lastMonth, 'Monthly', MONDAY).toISOString()).toBe(lastMonth)
    const yesterdayLate = new Date(MONDAY.getTime() - DAY_MS - 60_000).toISOString()
    expect(windowStart(yesterdayLate, 'Daily', MONDAY).toISOString()).toBe(yesterdayLate)
  })

  // No two runs start on the same millisecond, and a refused send leaves its mark two days old.
  it('keeps both days after one refused send, however the runs drift', () => {
    const twoRunsAgo = new Date(MONDAY.getTime() - 2 * DAY_MS - 900).toISOString()
    expect(windowStart(twoRunsAgo, 'Daily', MONDAY).toISOString()).toBe(twoRunsAgo)
  })

  /** ⚠ The clamp is the point: a section back on after months must not make them all "new". */
  it('clamps to one period when the watermark is missing or older than two', () => {
    const old = new Date(MONDAY.getTime() - 70 * DAY_MS).toISOString()
    expect(windowStart(old, 'Daily', MONDAY).getTime()).toBe(MONDAY.getTime() - DAY_MS)
    expect(windowStart(old, 'Monthly', MONDAY).getTime()).toBe(MONDAY.getTime() - 30 * DAY_MS)
    expect(windowStart(null, 'Weekly', MONDAY).getTime()).toBe(MONDAY.getTime() - 7 * DAY_MS)
  })
})
