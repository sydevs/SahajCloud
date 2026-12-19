/**
 * A schedule in words, built from its stored fields: the manager emails, the
 * atlas SEO one-liner, the Events form's banner, the import results and a
 * submission's Proposed Changes all word a repetition here.
 */

import { formatClockRange, formatShortDate, formatZoneName } from '@/lib/datetime'
import type { EventSchedule } from '@/types/schedule'

import { getLocalDateISO, getLocalTimeHHMM } from './scheduleHooks'
import { minutesOfDay } from './time'

interface ScheduleDescription {
  /** e.g. `Every week on Sunday, Tuesday at 6:00–6:30 PM`. */
  sentence: string
  /** The zone the sentence's clock times are read in, e.g. `New York time`. */
  zone: string
  /** A future start and the breaks — each a short phrase, and often none. */
  notes: string[]
}

const WEEKDAY_NAMES: Record<string, string> = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
}
const WEEK_ORDINALS: Record<string, string> = {
  '1': 'first',
  '2': 'second',
  '3': 'third',
  '4': 'fourth',
  '-1': 'last',
}

/** A day of the month in words, e.g. `21st`. */
export function ordinal(n: number): string {
  const suffixes = ['th', 'st', 'nd', 'rd']
  const v = n % 100
  return `${n}${suffixes[(v - 20) % 10] || suffixes[v] || suffixes[0]}`
}

/** Concise recurrence phrase, e.g. "Every week on Saturday". */
export function recurrencePhrase(schedule: Partial<EventSchedule>): string {
  const interval = schedule.interval && schedule.interval > 1 ? schedule.interval : 1
  switch (schedule.recurrenceType) {
    case 'DAILY':
      return interval === 1 ? 'Every day' : `Every ${interval} days`
    case 'WEEKLY': {
      const days = (schedule.weekdays ?? [])
        .map((day) => WEEKDAY_NAMES[day])
        .filter(Boolean)
        .join(', ')
      const every = interval === 1 ? 'Every week' : `Every ${interval} weeks`
      return days ? `${every} on ${days}` : every
    }
    case 'MONTHLY': {
      const every = interval === 1 ? 'Every month' : `Every ${interval} months`
      if (schedule.monthlyMode === 'weekday' && schedule.weekdayOfMonth) {
        const week = WEEK_ORDINALS[String(schedule.weekNumber)] ?? ''
        return `${every} on the ${week} ${WEEKDAY_NAMES[schedule.weekdayOfMonth]}`
          .replace(/\s+/g, ' ')
          .trim()
      }
      if (schedule.monthDay) return `${every} on the ${ordinal(schedule.monthDay)}`
      return every
    }
    default:
      return ''
  }
}

/** Day codes by `Date#getUTCDay`, Sunday first. */
const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const

function ending(schedule: Partial<EventSchedule>): string {
  if (schedule.endingType === 'count' && schedule.count) {
    return `, ${schedule.count} ${schedule.count === 1 ? 'time' : 'times'}`
  }
  const until = schedule.endingType === 'until' ? formatShortDate(schedule.untilDate) : ''
  return until ? ` until ${until}` : ''
}

function breaks(schedule: Partial<EventSchedule>): string | null {
  const ranges = (schedule.exclusions ?? []).flatMap((exclusion) => {
    const start = formatShortDate(exclusion?.startDate)
    if (!start) return []
    const end = formatShortDate(exclusion.endDate)
    const reason = exclusion.reason ? ` (${exclusion.reason})` : ''
    return [`${start}${end ? ` – ${end}` : ''}${reason}`]
  })
  return ranges.length > 0 ? `Breaks: ${ranges.join('; ')}` : null
}

/**
 * The schedule as a sentence, or null when it has no first date to read.
 *
 * A series' first date is named only while it is still ahead: once a series
 * runs it is just the rule's anchor, and the atlas wizard moves it whenever a
 * weekday is added, which would read as a change nobody asked for.
 */
export function describeSchedule(
  schedule: Partial<EventSchedule>,
  { now = new Date() }: { now?: Date } = {},
): ScheduleDescription | null {
  if (!schedule.firstDate) return null
  const timeZone = schedule.firstDate_tz || 'UTC'
  const startDay = getLocalDateISO(schedule.firstDate, timeZone)
  const startMinutes = minutesOfDay(getLocalTimeHHMM(schedule.firstDate, timeZone))
  if (!startDay || startMinutes === null) return null

  const time = formatClockRange(startMinutes, minutesOfDay(schedule.endTime))
  const zone = formatZoneName(timeZone)
  const date = formatShortDate(schedule.firstDate, timeZone)

  if (!schedule.recurrenceType) {
    return { sentence: `Once, on ${date} at ${time}`, zone, notes: [] }
  }

  // The rule falls back to the first date for a day the fields leave out.
  const phrase = recurrencePhrase({
    ...schedule,
    weekdays: schedule.weekdays?.length
      ? schedule.weekdays
      : [DAY_CODES[new Date(`${startDay}T12:00:00Z`).getUTCDay()]!],
    monthDay: schedule.monthDay ?? Number(startDay.slice(8, 10)),
  })
  const upcoming = startDay >= (getLocalDateISO(now.toISOString(), timeZone) ?? '')
  const skipped = breaks(schedule)

  return {
    sentence: `${phrase} at ${time}${ending(schedule)}`,
    zone,
    notes: [...(upcoming ? [`Starting ${date}`] : []), ...(skipped ? [skipped] : [])],
  }
}
