import type { FormState } from 'payload'

import { toText } from 'rrule-temporal/totext'

import { buildRRuleTemporal } from '@/lib/schedule/scheduleHooks'
import type { EventSchedule } from '@/types/schedule'

/** What the banner says. */
interface Summary {
  title: string
  detail: string
}

const EMPTY: Summary = {
  title: 'No schedule yet',
  detail:
    'Set the first date and time below, and how often it repeats. A summary appears here as you fill them in.',
}

/**
 * Read the schedule group's values from form state, where its sub-fields sit
 * as flat paths: `{groupPath}.{subField}`.
 */
function extractScheduleValues(
  formState: FormState,
  groupPath: string,
): Partial<EventSchedule> & { breaks: number } {
  const get = (subField: string) => formState[`${groupPath}.${subField}`]?.value
  const exclusions = formState[`${groupPath}.exclusions`]
  return {
    firstDate: get('firstDate') as EventSchedule['firstDate'],
    firstDate_tz: get('firstDate_tz') as EventSchedule['firstDate_tz'],
    recurrenceType: get('recurrenceType') as EventSchedule['recurrenceType'],
    interval: get('interval') as EventSchedule['interval'],
    weekdays: get('weekdays') as EventSchedule['weekdays'],
    monthlyMode: get('monthlyMode') as EventSchedule['monthlyMode'],
    monthDay: get('monthDay') as EventSchedule['monthDay'],
    weekNumber: get('weekNumber') as EventSchedule['weekNumber'],
    weekdayOfMonth: get('weekdayOfMonth') as EventSchedule['weekdayOfMonth'],
    endingType: get('endingType') as EventSchedule['endingType'],
    count: get('count') as EventSchedule['count'],
    untilDate: get('untilDate') as EventSchedule['untilDate'],
    breaks: exclusions?.rows?.length ?? 0,
  }
}

function formatDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
}

function formatTime(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date)
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/**
 * The schedule as the banner states it: the recurrence in words as its title
 * (`rrule-temporal`'s `toText`), or the one date of a one-off; and below it,
 * where the series starts and how many breaks it takes. Until a first date is
 * set, what to fill in.
 */
export function summarizeSchedule(formState: FormState, groupPath: string): Summary | null {
  const values = extractScheduleValues(formState, groupPath)
  if (!values.firstDate) return EMPTY

  const timeZone = values.firstDate_tz || 'UTC'
  const first = new Date(values.firstDate)
  if (isNaN(first.getTime())) return null

  try {
    if (!values.recurrenceType) {
      return {
        title: `Once, on ${formatDate(first, timeZone)} at ${formatTime(first, timeZone)}`,
        detail: `Times are in ${timeZone}.`,
      }
    }

    // The rule the server stores, so the banner cannot describe a different series.
    const rule = buildRRuleTemporal(values)
    if (!rule) return null
    const breaks = values.breaks ? `, with ${plural(values.breaks, 'scheduled break')}` : ''
    return {
      title: toText(rule.toString()).replace(/^./, (char) => char.toUpperCase()),
      detail: `Starting ${formatDate(first, timeZone)}${breaks}.`,
    }
  } catch {
    return null
  }
}
