/**
 * The admin schedule banner (`summarizeSchedule`): the sentence an editor reads
 * above the schedule group as they fill it in. No Payload boot — it reads form
 * state only.
 *
 * The lane runs in `Asia/Tokyo` (`vitest.config.mts`), which is the point for
 * the `until` case: the banner once wrote that date as end of day in **UTC**,
 * so a series east of UTC was named a day late.
 */
import type { FormState } from 'payload'

import { describe, expect, it } from 'vitest'

import { summarizeSchedule } from '@/components/admin/ScheduleSummary/summary'

/** Form state for the `schedule` group, whose sub-fields sit at flat paths. */
const formState = (values: Record<string, unknown>, breaks = 0) =>
  ({
    ...Object.fromEntries(Object.entries(values).map(([k, value]) => [`schedule.${k}`, { value }])),
    'schedule.exclusions': { rows: Array.from({ length: breaks }, () => ({})) },
  }) as unknown as FormState

const banner = (values: Record<string, unknown>, breaks = 0) =>
  summarizeSchedule(formState(values, breaks), 'schedule')

describe('schedule banner', () => {
  it('asks for a first date before it says anything else', () => {
    expect(banner({})?.title).toBe('No schedule yet')
  })

  // The date reads `10 Jun 2026`, the house `en-GB` spelling, since #1409 put
  // this banner on `@/lib/datetime`. It read `Jun 10, 2026` before.
  it('names the single date of a one-off', () => {
    expect(banner({ firstDate: '2026-06-10T09:00:00.000Z', firstDate_tz: 'Asia/Tokyo' })).toEqual({
      title: 'Once, on 10 Jun 2026 at 6:00 PM',
      detail: 'Times are in Asia/Tokyo.',
    })
  })

  it('ends an `until` series on its own last day, not the next one', () => {
    // 6 PM Tuesdays in Tokyo, ending 31 March. End of day in UTC would carry
    // the rule into 1 April there and name that instead.
    expect(
      banner({
        firstDate: '2026-01-06T09:00:00.000Z',
        firstDate_tz: 'Asia/Tokyo',
        recurrenceType: 'WEEKLY',
        interval: 1,
        weekdays: ['TU'],
        endingType: 'until',
        untilDate: '2026-03-31',
      })?.title,
    ).toBe('Every week on Tuesday at 6 PM GMT+9 until March 31, 2026')
  })

  it('counts the exclusion rows as scheduled breaks', () => {
    expect(
      banner(
        {
          firstDate: '2026-06-10T09:00:00.000Z',
          firstDate_tz: 'Asia/Tokyo',
          recurrenceType: 'MONTHLY',
          interval: 1,
          monthlyMode: 'date',
          monthDay: 12,
        },
        2,
      )?.detail,
    ).toBe('Starting 10 Jun 2026, with 2 scheduled breaks.')
  })

  it('has nothing to say about an unparseable first date', () => {
    expect(banner({ firstDate: 'not-a-date', firstDate_tz: 'Asia/Tokyo' })).toBeNull()
  })
})
