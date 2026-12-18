/**
 * A schedule in words, in the event's own zone: the Events form's banner
 * (`ScheduleSummary`) and a submission's Proposed Changes both read it, so the
 * two screens never describe one schedule two ways.
 */

import { Temporal } from '@js-temporal/polyfill'
import { toText } from 'rrule-temporal/totext'

import { formatClockRange, formatShortDate, formatZoneName } from '@/lib/datetime'
import type { EventSchedule } from '@/types/schedule'

import { buildRRuleTemporal } from './scheduleHooks'
import { minutesOfDay } from './time'

interface ScheduleDescription {
  /** e.g. `Every week on Sunday and Tuesday at 6:00–6:30 PM`. */
  sentence: string
  /** The zone, a future start, the breaks — each a short phrase. */
  notes: string[]
}

/** rrule's ordinals, as a sentence says them. */
const ORDINAL_WORDS: Record<string, string> = {
  '1st': 'first',
  '2nd': 'second',
  '3rd': 'third',
  '4th': 'fourth',
  '5th': 'fifth',
  last: 'last',
}

/**
 * ⚠ **Patches rrule-temporal's English**, pinned phrase by phrase in
 * `schedule-summary.spec.ts`: an upgrade that rewords `toText` fails there.
 */
function polish(text: string): string {
  return text
    .replace(/\bon (1st|2nd|3rd|4th|5th|last) /g, (_, ordinal: string) => {
      return `on the ${ORDINAL_WORDS[ordinal]} `
    })
    .replace(/ day of the month\b/, '')
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

/** A date-only column as its calendar day. Payload may store one as a full ISO instant. */
const calendarDay = (value: string) => formatShortDate(`${value.split('T')[0]}T12:00:00Z`)

/**
 * The repetition alone — no time, no ending — so this module places both. rrule
 * puts the time first and the ending after it, in its own date format.
 */
function repetition(schedule: Partial<EventSchedule>, start: Temporal.ZonedDateTime) {
  const rule = buildRRuleTemporal({
    ...schedule,
    // Midnight: rrule then names no time of day.
    firstDate: start.startOfDay().toInstant().toString(),
    endingType: null,
    count: null,
    untilDate: null,
    exclusions: [],
  })
  if (!rule) return null
  const words = polish(toText(rule.toString(), 'en'))
  // rrule drops the days of a fortnightly weekday series ("every 2 weeks").
  const days = schedule.weekdays ?? []
  const fortnightly = schedule.recurrenceType === 'WEEKLY' && (schedule.interval ?? 1) > 1
  if (!fortnightly || days.length === 0 || words.includes(' on ')) {
    return words
  }
  const names = WEEKDAY_ORDER.filter((code) => days.includes(code)).map((code) => DAY_NAMES[code])
  return `${words} on ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]}`
}

const DAY_NAMES = {
  MO: 'Monday',
  TU: 'Tuesday',
  WE: 'Wednesday',
  TH: 'Thursday',
  FR: 'Friday',
  SA: 'Saturday',
  SU: 'Sunday',
} as const
const WEEKDAY_ORDER = Object.keys(DAY_NAMES) as (keyof typeof DAY_NAMES)[]

function ending(schedule: Partial<EventSchedule>): string {
  if (schedule.endingType === 'count' && schedule.count) {
    return `, ${plural(schedule.count, 'time')}`
  }
  if (schedule.endingType === 'until' && schedule.untilDate) {
    return ` until ${calendarDay(schedule.untilDate)}`
  }
  return ''
}

function breaks(schedule: Partial<EventSchedule>): string | null {
  const ranges = (schedule.exclusions ?? []).flatMap((exclusion) => {
    if (!exclusion?.startDate) return []
    const end = exclusion.endDate ? ` – ${calendarDay(exclusion.endDate)}` : ''
    const reason = exclusion.reason ? ` (${exclusion.reason})` : ''
    return [`${calendarDay(exclusion.startDate)}${end}${reason}`]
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

  let start: Temporal.ZonedDateTime
  try {
    start = Temporal.Instant.from(schedule.firstDate).toZonedDateTimeISO(timeZone)
  } catch {
    return null
  }

  const time = formatClockRange(start.hour * 60 + start.minute, minutesOfDay(schedule.endTime))
  const zone = formatZoneName(timeZone)

  if (!schedule.recurrenceType) {
    return {
      sentence: `Once, on ${formatShortDate(schedule.firstDate, timeZone)} at ${time}`,
      notes: [zone],
    }
  }

  let words: string | null
  try {
    words = repetition(schedule, start)
  } catch {
    return null
  }
  if (!words) return null

  const today = Temporal.Instant.fromEpochMilliseconds(now.getTime())
    .toZonedDateTimeISO(timeZone)
    .toPlainDate()
  const upcoming = Temporal.PlainDate.compare(start.toPlainDate(), today) >= 0
  const notes = [
    zone,
    ...(upcoming ? [`Starting ${formatShortDate(schedule.firstDate, timeZone)}`] : []),
  ]
  const skipped = breaks(schedule)
  if (skipped) notes.push(skipped)

  return {
    sentence: `${words.replace(/^./, (char) => char.toUpperCase())} at ${time}${ending(schedule)}`,
    notes,
  }
}
