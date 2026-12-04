import type { FormState } from 'payload'

import { toText } from 'rrule-temporal/totext'

import { buildRRuleTemporal } from '@/lib/schedule/scheduleHooks'
import type { EventSchedule } from '@/types/schedule'

/** Extracted schedule sub-field values from form state. */
interface ScheduleFormValues {
  firstDate?: string
  firstDate_tz?: string
  recurrenceType?: string
  interval?: number
  weekdays?: string[]
  monthlyMode?: string
  monthDay?: number
  weekNumber?: string
  weekdayOfMonth?: string
  endingType?: string
  count?: number
  untilDate?: string
  breaks: number
}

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
function extractScheduleValues(formState: FormState, groupPath: string): ScheduleFormValues {
  const get = (subField: string) => formState[`${groupPath}.${subField}`]?.value
  const exclusions = formState[`${groupPath}.exclusions`]
  return {
    firstDate: get('firstDate') as string | undefined,
    firstDate_tz: get('firstDate_tz') as string | undefined,
    recurrenceType: get('recurrenceType') as string | undefined,
    interval: get('interval') as number | undefined,
    weekdays: get('weekdays') as string[] | undefined,
    monthlyMode: get('monthlyMode') as string | undefined,
    monthDay: get('monthDay') as number | undefined,
    weekNumber: get('weekNumber') as string | undefined,
    weekdayOfMonth: get('weekdayOfMonth') as string | undefined,
    endingType: get('endingType') as string | undefined,
    count: get('count') as number | undefined,
    untilDate: get('untilDate') as string | undefined,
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
    const rule = buildRRuleTemporal(values as Partial<EventSchedule>)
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
