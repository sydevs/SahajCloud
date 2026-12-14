/**
 * The one home for the English date and time matrix (#1409). Every other spec
 * proves its own surface reads these, with a case or two — never the matrix.
 *
 * ⚠ **The lane runs in `Asia/Tokyo`** (`sharedTestEnv`, `vitest.config.mts`),
 * which is what lets the zone cases below mean anything: a formatter that
 * ignored its `timeZone` would still read correctly under a UTC runner.
 */
import { describe, expect, it } from 'vitest'

import {
  formatDateTime,
  formatDayMonth,
  formatLongDate,
  formatMonth,
  formatShortDate,
  formatTimeOfDay,
  readerZone,
} from '@/lib/datetime'

/** 19:00 in New York on Tue 3 Nov is already 4 Nov in UTC. */
const SESSION = '2026-11-04T00:00:00.000Z'
const NEW_YORK = 'America/New_York'

describe('an English date', () => {
  it('spells a long date, a short one, and a day and month', () => {
    const noon = '2026-07-19T12:00:00.000Z'

    expect(formatLongDate(noon)).toBe('Sunday, 19 July 2026')
    expect(formatShortDate(noon)).toBe('19 Jul 2026')
    expect(formatDayMonth(noon)).toBe('19 Jul')
    expect(formatMonth(noon)).toBe('July')
  })

  it('dates an instant in the zone it is given, not the one the host is in', () => {
    expect(formatShortDate(SESSION, NEW_YORK)).toBe('3 Nov 2026')
    expect(formatLongDate(SESSION, NEW_YORK)).toBe('Tuesday, 3 November 2026')
    expect(formatMonth(SESSION, NEW_YORK)).toBe('November')
  })

  /** UTC, not the host's zone: the lane and production would otherwise differ. */
  it('dates an instant in UTC when no zone is given', () => {
    expect(formatShortDate(SESSION)).toBe('4 Nov 2026')
  })
})

describe('an English clock time', () => {
  it('reads 12-hour, in the zone it is given', () => {
    expect(formatTimeOfDay(SESSION, NEW_YORK)).toBe('7:00 PM')
    expect(formatTimeOfDay(SESSION, 'UTC')).toBe('12:00 AM')
  })

  /**
   * ICU puts U+202F before AM/PM. Two of the four call sites replaced it and
   * two did not, so a time copied out of the admin panel carried a character
   * nothing else in the line used.
   */
  it('separates AM and PM with an ordinary space', () => {
    expect(formatTimeOfDay(SESSION, NEW_YORK)).not.toContain(' ')
  })

  it('takes a Date and epoch milliseconds as well as an ISO string', () => {
    const epoch = Date.parse(SESSION)

    expect(formatTimeOfDay(new Date(epoch), NEW_YORK)).toBe('7:00 PM')
    expect(formatTimeOfDay(epoch, NEW_YORK)).toBe('7:00 PM')
  })
})

describe('a date and clock together', () => {
  /** 24-hour: a row carrying a full date is read as a record, not an appointment. */
  it('reads 24-hour, in the zone it is given', () => {
    expect(formatDateTime(SESSION, 'UTC')).toBe('4 Nov 2026, 00:00')
    expect(formatDateTime(SESSION, NEW_YORK)).toBe('3 Nov 2026, 19:00')
  })

  /**
   * ⚠ UTC, like every other format here. The reader's own zone is what
   * `readerZone()` spells, and only a client surface may ask for it — the
   * default must not be the container's zone (#1158).
   */
  it('reads UTC when no zone is given', () => {
    expect(formatDateTime(SESSION)).toBe('4 Nov 2026, 00:00')
  })

  it("renders in the reader's own zone when asked", () => {
    // The lane pins Asia/Tokyo, so this is a zone and not a tautology.
    expect(readerZone()).toBe('Asia/Tokyo')
    expect(formatDateTime(SESSION, readerZone())).toBe('4 Nov 2026, 09:00')
  })
})

describe('an instant that is no instant', () => {
  /** `Invalid Date` renders into a sentence a reader sees; a gap is better. */
  it.each([
    ['an unparseable string', 'not-a-date'],
    ['an empty string', ''],
    ['a null column', null],
    ['an absent column', undefined],
  ])('answers the empty string for %s', (_name, value) => {
    expect(formatLongDate(value)).toBe('')
    expect(formatShortDate(value)).toBe('')
    expect(formatDayMonth(value)).toBe('')
    expect(formatMonth(value)).toBe('')
    expect(formatDateTime(value)).toBe('')
    expect(formatTimeOfDay(value, 'UTC')).toBe('')
  })

  /** ⚠ `new Date(null)` is the epoch, so a null column would date to 1970. */
  it('does not read a null column as the epoch', () => {
    expect(formatShortDate(null)).not.toContain('1970')
    expect(formatShortDate(0)).toBe('1 Jan 1970')
  })
})
