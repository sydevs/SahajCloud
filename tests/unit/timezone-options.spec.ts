import { createHash } from 'node:crypto'

import { rawTimeZones } from '@vvo/tzdb'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { SUPPORTED_TIMEZONES } from '@/lib/timezones'

/**
 * The pinned member list, as a digest of the values in order.
 *
 * Every `timezone: true` field bakes a Postgres enum from this list, so both the
 * membership and the ORDER are schema. The order is each value's own name
 * (#1405); the `rawOffsetInMinutes` key before it moved whenever tzdb refreshed
 * a jurisdiction's standard offset, and the `getTimeZones()` call before that
 * moved at every DST boundary and decided membership too, dropping any zone the
 * host's ICU could not format (#722).
 *
 * When this goes red, the list changed. Regenerate it deliberately and ship the
 * migration in the same PR. Never update the digest to match a diff you have not
 * read: `pnpm db:migrations:create` will drop and recreate five enum types.
 */
const PINNED_LENGTH = 581
const PINNED_DIGEST = '5f4a2cba09a5aa976f58c240ce39a93ed4ca26291b0adfbaa8a88c3b518165cb'

const digestOf = (values: string[]) => createHash('sha256').update(values.join('\n')).digest('hex')

describe('SUPPORTED_TIMEZONES', () => {
  const options = SUPPORTED_TIMEZONES

  afterEach(() => {
    vi.doUnmock('@vvo/tzdb')
    vi.resetModules()
  })

  it('pins the exact member list, because the order is baked into five Postgres enums', () => {
    const values = options.map((o) => o.value)
    expect(values.length).toBe(PINNED_LENGTH)
    expect(digestOf(values)).toBe(PINNED_DIGEST)
  })

  /**
   * The subject of the three cases below. `America/Vancouver` owns exactly two
   * values — itself and the alias `Canada/Pacific` — and no other zone, seed or
   * `Etc/GMT*` entry claims either, so what happens to them is this module's
   * doing and nothing else's.
   */
  const VANCOUVER = 'America/Vancouver'
  const ALIAS = 'Canada/Pacific'
  const vancouver = rawTimeZones.find((z) => z.name === VANCOUVER)!
  const exceptVancouver = rawTimeZones.filter((z) => z.name !== VANCOUVER)

  it('keeps the order when a jurisdiction changes its standard offset', async () => {
    // The defect: an offset key moved 260 of the 581 enum positions on a tzdb
    // refresh that added and removed nothing (#1405).
    vi.doMock('@vvo/tzdb', () => ({
      rawTimeZones: [...exceptVancouver, { ...vancouver, rawOffsetInMinutes: -480 }],
    }))
    vi.resetModules()

    const { SUPPORTED_TIMEZONES: shifted } = await import('@/lib/timezones')

    expect(shifted).toEqual(options)
  })

  it('keeps the order when a name is promoted out of a zone group', async () => {
    // A refresh can give a group member its own canonical record, which a
    // zone-level sort cannot absorb: it leaves its old block for its own.
    vi.doMock('@vvo/tzdb', () => ({
      rawTimeZones: [
        ...exceptVancouver,
        { ...vancouver, group: vancouver.group.filter((g) => g !== ALIAS) },
        { ...vancouver, name: ALIAS, group: [ALIAS] },
      ],
    }))
    vi.resetModules()

    const { SUPPORTED_TIMEZONES: promoted } = await import('@/lib/timezones')

    // The promoted record carries the same `rawFormat`, so the labels match too.
    expect(promoted).toEqual(options)
  })

  it('actually reads the spliced zone, so neither case above can pass vacuously', async () => {
    // Both cases assert that nothing changed, so a splice that stopped reaching
    // the module would leave them green forever. Same splice, visible field.
    vi.doMock('@vvo/tzdb', () => ({
      rawTimeZones: [...exceptVancouver, { ...vancouver, rawFormat: 'SPLICED' }],
    }))
    vi.resetModules()

    const { SUPPORTED_TIMEZONES: relabelled } = await import('@/lib/timezones')

    const labelOf = (value: string) => relabelled.find((o) => o.value === value)?.label
    expect(labelOf(VANCOUVER)).toBe('SPLICED')
    expect(labelOf(ALIAS)).toBe('SPLICED')
  })

  it('ignores the order the tzdb export happens to arrive in', async () => {
    // The real defect: the list inherited its input's order. Feeding the same
    // zones back reversed must change nothing at all.
    vi.doMock('@vvo/tzdb', () => ({ rawTimeZones: [...rawTimeZones].reverse() }))
    vi.resetModules()

    const { SUPPORTED_TIMEZONES: reordered } = await import('@/lib/timezones')

    // Deliberately NOT compared against the pinned digest — that is the case
    // above. This one fails only when the input's order leaks into the output,
    // labels included: the zone sort is all that keeps a label off that order.
    expect(reordered).toEqual(options)
  })

  it('actually reads the mocked export, so the case above cannot pass vacuously', async () => {
    // Without this, a mock that silently stopped applying would leave the
    // reversal case asserting the real module against itself, forever green.
    vi.doMock('@vvo/tzdb', () => ({ rawTimeZones: rawTimeZones.slice(0, 2) }))
    vi.resetModules()

    const { SUPPORTED_TIMEZONES: truncated } = await import('@/lib/timezones')

    expect(truncated.length).toBeLessThan(PINNED_LENGTH)
  })

  it('never calls getTimeZones(), which drops zones the host ICU cannot format', async () => {
    // `getTimeZones()` resolves each zone through Intl and silently skips the
    // ones that throw, so an older runtime would build a shorter enum. Reaching
    // for it here must be impossible, not merely avoided today.
    vi.doMock('@vvo/tzdb', () => ({
      rawTimeZones,
      getTimeZones: () => {
        throw new Error('getTimeZones() is host-dependent — read rawTimeZones instead')
      },
    }))
    vi.resetModules()

    const { SUPPORTED_TIMEZONES: viaRaw } = await import('@/lib/timezones')

    expect(digestOf(viaRaw.map((o) => o.value))).toBe(PINNED_DIGEST)
  })

  /**
   * `Intl` is the oracle for these 27 and only these 27 (#729). It is unsafe
   * for MEMBERSHIP — that is the whole reason this module reads `rawTimeZones`
   * — but a POSIX `Etc/GMT*` zone is a fixed offset with no DST and no ICU
   * naming history, so every host formats it identically.
   */
  // Any instant works — a POSIX `Etc/GMT*` zone has no DST — so pin one.
  const INSTANT = new Date(Date.UTC(2026, 0, 1))

  const realOffsetOf = (zone: string) => {
    const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'longOffset' })
      .formatToParts(INSTANT)
      .find((p) => p.type === 'timeZoneName')?.value
    // Some ICU versions render a zero offset as a bare `GMT`.
    return name === 'GMT' ? '+00:00' : name?.replace(/^GMT/, '')
  }

  it('labels every Etc/GMT* zone with its real offset, not the inverted POSIX name', () => {
    // POSIX inverts the sign in the name: `Etc/GMT-3` is UTC+3. Reading that
    // sign straight through labelled all 27 with the opposite offset, so an
    // operator picking `(UTC-03:00) Etc/GMT-3` for São Paulo set UTC+03:00.
    const etc = options.filter((o) => o.value.startsWith('Etc/GMT'))
    expect(etc.length).toBe(27)

    for (const { value, label } of etc) {
      const offset = realOffsetOf(value)
      // A zone Intl declined to format would otherwise pass vacuously.
      expect(offset).toMatch(/^[+-]\d{2}:00$/)
      expect(label).toBe(`(UTC${offset}) ${value}`)
    }
  })

  it('pins the measured labels literally, so the case above cannot mirror a flip', () => {
    // The Intl case derives its expectation. These do not, so a sign flip in
    // BOTH the module and the oracle still goes red here.
    const labelOf = (value: string) => options.find((o) => o.value === value)?.label

    expect(labelOf('Etc/GMT-14')).toBe('(UTC+14:00) Etc/GMT-14')
    expect(labelOf('Etc/GMT-3')).toBe('(UTC+03:00) Etc/GMT-3')
    expect(labelOf('Etc/GMT')).toBe('(UTC+00:00) Etc/GMT')
    expect(labelOf('Etc/GMT+3')).toBe('(UTC-03:00) Etc/GMT+3')
    expect(labelOf('Etc/GMT+12')).toBe('(UTC-12:00) Etc/GMT+12')
  })

  it('returns the bundled IANA zone set', () => {
    expect(options.length).toBeGreaterThan(40)
  })

  it('gives every option a non-empty IANA value and label', () => {
    for (const option of options) {
      expect(option.value.length).toBeGreaterThan(0)
      expect(option.label.length).toBeGreaterThan(0)
    }
  })

  it('includes well-known IANA zone values', () => {
    const values = options.map((o) => o.value)
    expect(values).toContain('Europe/London')
    expect(values).toContain('America/New_York')
    expect(values).toContain('Asia/Tokyo')
  })

  it('has unique values', () => {
    const values = options.map((o) => o.value)
    expect(new Set(values).size).toBe(values.length)
  })
})
