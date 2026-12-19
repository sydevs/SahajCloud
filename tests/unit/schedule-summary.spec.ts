/**
 * A schedule in words (`describeSchedule`): the sentence the Events form's banner
 * and a submission's Proposed Changes both show. No Payload boot.
 *
 * The lane runs in `Asia/Tokyo` (`vitest.config.mts`), which is the point for
 * the `until` case: the banner once wrote that date as end of day in **UTC**,
 * so a series east of UTC was named a day late.
 */
import type { FormState } from 'payload'

import { describe, expect, it } from 'vitest'

import { liveScheduleSummary } from '@/components/admin/EventImport/scheduleSummary'
import { summarizeSchedule } from '@/components/admin/ScheduleSummary/summary'
import { describeSchedule } from '@/lib/schedule/summary'
import type { EventSchedule } from '@/types/schedule'

const NOW = new Date('2026-12-18T00:00:00.000Z')
const described = (schedule: Partial<EventSchedule>) => describeSchedule(schedule, { now: NOW })

/** 6:30 PM in Berlin, a Monday in winter. */
const BERLIN = { firstDate: '2026-01-05T17:30:00.000Z', firstDate_tz: 'Europe/Berlin' } as const

describe('describeSchedule', () => {
  it('reads a weekly series in its own zone, with the end time', () => {
    // The case that prompted it: the diff showed `23:00 UTC` for 6 PM in New York.
    expect(
      described({
        firstDate: '2025-01-19T23:00:00.000Z',
        firstDate_tz: 'America/New_York',
        endTime: '18:30',
        recurrenceType: 'WEEKLY',
        interval: 1,
        weekdays: ['SU', 'TU'],
      }),
    ).toEqual({
      sentence: 'Every week on Sunday, Tuesday at 6:00–6:30 PM',
      zone: 'New York time',
      notes: [],
    })
  })

  it('names a series’ first date only while it is still ahead', () => {
    const weekly: Partial<EventSchedule> = {
      recurrenceType: 'WEEKLY',
      interval: 1,
      weekdays: ['TU'],
    }
    expect(described({ ...weekly, ...BERLIN })?.notes).toEqual([])
    expect(
      described({ ...weekly, firstDate: '2027-01-05T17:30:00.000Z', firstDate_tz: 'Europe/Berlin' })
        ?.notes,
    ).toEqual(['Starting 5 Jan 2027'])
  })

  it('names the single date of a one-off', () => {
    expect(
      described({ firstDate: '2026-06-10T09:00:00.000Z', firstDate_tz: 'Asia/Tokyo' }),
    ).toEqual({ sentence: 'Once, on 10 Jun 2026 at 6:00 PM', zone: 'Tokyo time', notes: [] })
  })

  it('ends an `until` series on its own last day, not the next one', () => {
    // 6 PM Tuesdays in Tokyo, ending 31 March. End of day in UTC would carry
    // the rule into 1 April there and name that instead.
    expect(
      described({
        firstDate: '2026-01-06T09:00:00.000Z',
        firstDate_tz: 'Asia/Tokyo',
        recurrenceType: 'WEEKLY',
        interval: 1,
        weekdays: ['TU'],
        endingType: 'until',
        untilDate: '2026-03-31',
      })?.sentence,
    ).toBe('Every week on Tuesday at 6:00 PM until 31 Mar 2026')
  })

  it.each([
    [
      {
        monthlyMode: 'weekday',
        weekNumber: '1',
        weekdayOfMonth: 'MO',
        endingType: 'count',
        count: 10,
      },
      'Every month on the first Monday at 6:30 PM, 10 times',
    ],
    [
      { monthlyMode: 'weekday', weekNumber: '-1', weekdayOfMonth: 'FR' },
      'Every month on the last Friday at 6:30 PM',
    ],
    [{ monthlyMode: 'date', monthDay: 15 }, 'Every month on the 15th at 6:30 PM'],
  ] as const)('words a monthly series plainly: %j', (monthly, sentence) => {
    expect(
      described({ ...BERLIN, recurrenceType: 'MONTHLY', interval: 1, ...monthly })?.sentence,
    ).toBe(sentence)
  })

  it('keeps the days of a fortnightly weekday series', () => {
    expect(
      described({
        ...BERLIN,
        recurrenceType: 'WEEKLY',
        interval: 2,
        weekdays: ['MO', 'TU', 'WE', 'TH', 'FR'],
      })?.sentence,
    ).toBe('Every 2 weeks on Monday, Tuesday, Wednesday, Thursday, Friday at 6:30 PM')
  })

  it('falls back to the first date for a day the fields leave out', () => {
    expect(described({ ...BERLIN, recurrenceType: 'WEEKLY', interval: 1 })?.sentence).toBe(
      'Every week on Monday at 6:30 PM',
    )
    expect(
      described({ ...BERLIN, recurrenceType: 'MONTHLY', interval: 1, monthlyMode: 'date' })
        ?.sentence,
    ).toBe('Every month on the 5th at 6:30 PM')
  })

  it('reads the start time on a day daylight saving skips midnight', () => {
    // Havana springs forward at midnight, so 8 March 2026 has no 00:00 to anchor a rule on.
    expect(
      described({
        firstDate: '2026-03-08T23:30:00.000Z',
        firstDate_tz: 'America/Havana',
        recurrenceType: 'WEEKLY',
        interval: 1,
        weekdays: ['SU'],
      })?.sentence,
    ).toBe('Every week on Sunday at 7:30 PM')
  })

  it('lists the breaks with their dates and reasons', () => {
    expect(
      described({
        ...BERLIN,
        recurrenceType: 'WEEKLY',
        interval: 1,
        exclusions: [
          { startDate: '2026-12-24', endDate: '2027-01-02', reason: 'Holidays' },
          { startDate: '2027-04-01T00:00:00.000Z' },
        ],
      })?.notes,
    ).toEqual(['Breaks: 24 Dec 2026 – 2 Jan 2027 (Holidays); 1 Apr 2027'])
  })

  it.each([
    ['UTC', 'UTC'],
    ['Etc/GMT-3', 'UTC+3'],
    ['America/Argentina/Buenos_Aires', 'Buenos Aires time'],
  ])('names the zone %s as %s', (zone, name) => {
    expect(described({ firstDate: BERLIN.firstDate, firstDate_tz: zone as 'UTC' })?.zone).toBe(name)
  })

  it('has nothing to say about an unparseable first date', () => {
    expect(described({ firstDate: 'not-a-date', firstDate_tz: 'Asia/Tokyo' })).toBeNull()
  })
})

/** Form state for the `schedule` group, whose sub-fields sit at flat paths. */
const formState = (values: Record<string, unknown>) =>
  Object.fromEntries(
    Object.entries(values).map(([key, value]) => [`schedule.${key}`, { value }]),
  ) as unknown as FormState

describe('schedule banner', () => {
  it('asks for a first date before it says anything else', () => {
    expect(summarizeSchedule(formState({}), 'schedule')?.title).toBe('No schedule yet')
  })

  it('reads the breaks out of their array rows', () => {
    const state = {
      ...formState({
        ...BERLIN,
        recurrenceType: 'WEEKLY',
        interval: 1,
        'exclusions.0.startDate': '2026-12-24',
      }),
      'schedule.exclusions': { rows: [{ id: 'a' }] },
    } as unknown as FormState
    expect(summarizeSchedule(state, 'schedule')).toEqual({
      title: 'Every week on Monday at 6:30 PM',
      detail: 'Berlin time · Breaks: 24 Dec 2026',
    })
  })
})

describe('import results row', () => {
  it('names the zone beside the sentence', () => {
    // Nothing else on the row says which zone the clock times are read in.
    expect(liveScheduleSummary({ ...BERLIN, recurrenceType: 'WEEKLY', interval: 1 }, false)).toBe(
      'Every week on Monday at 6:30 PM · Berlin time',
    )
  })
})
