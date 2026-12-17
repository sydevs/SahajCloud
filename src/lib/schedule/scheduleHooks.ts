/**
 * Computes the virtual `icalRule` and `upcomingDates` from the Group field's
 * sub-fields, plus the **stored** `lastDate` column — end of the final
 * occurrence's local day, `null` when it never ends. Being a real column is what
 * makes "has this schedule run out?" answerable in a `where`
 * (`@/lib/schedule/scheduleStatus`).
 *
 * `rrule-temporal` expands recurrences through `Temporal.ZonedDateTime`, so a DST
 * transition needs no conversion of ours. Values are stored in iCalendar conventions
 * (uppercase DAILY/WEEKLY/MONTHLY, weekday codes MO-SU), so nothing maps to RRULE.
 *
 * @see https://icalendar.org/iCalendar-RFC-5545/3-8-5-3-recurrence-rule.html
 * @see https://github.com/ggaabe/rrule-temporal
 */

import type { FieldHook } from 'payload'

import { Temporal } from '@js-temporal/polyfill'
import { type RRuleOptions, RRuleTemporal } from 'rrule-temporal'

import type { EventSchedule, ExclusionRange } from '@/types/schedule'

/**
 * A rule whose occurrences are `@js-temporal/polyfill` values. Every rule here passes
 * `temporal: Temporal`: without it rrule-temporal returns its own implementation's values,
 * which `Temporal.PlainDate.compare` and `ZonedDateTime.compare` here refuse.
 */
export type ScheduleRule = RRuleTemporal<Temporal.ZonedDateTime>

/** Number of upcoming occurrences to compute */
const UPCOMING_COUNT = 10

/** Maximum months ahead to search for occurrences */
const MAX_MONTHS_AHEAD = 6

/** Supported recurrence types */
const SUPPORTED_FREQ = new Set(['DAILY', 'WEEKLY', 'MONTHLY'])

/**
 * Extract local time as HH:MM from a UTC datetime + timezone.
 * Exported for use in field validation (endTime comparison).
 */
export function getLocalTimeHHMM(utcDateStr: string, timezone: string): string | null {
  try {
    const zdt = Temporal.Instant.from(utcDateStr).toZonedDateTimeISO(timezone)
    return `${String(zdt.hour).padStart(2, '0')}:${String(zdt.minute).padStart(2, '0')}`
  } catch {
    return null
  }
}

/** Extract the local calendar date as YYYY-MM-DD from a UTC datetime + timezone. */
export function getLocalDateISO(utcDateStr: string, timezone: string): string | null {
  try {
    return Temporal.Instant.from(utcDateStr).toZonedDateTimeISO(timezone).toPlainDate().toString()
  } catch {
    return null
  }
}

/**
 * Parse a date string to Temporal.PlainDate.
 * Handles both YYYY-MM-DD and ISO datetime formats (PayloadCMS dayOnly
 * fields may store full ISO datetime strings like "2025-03-17T00:00:00.000Z").
 * Returns null for invalid input.
 */
function parseDateOnly(dateStr: string): Temporal.PlainDate | null {
  try {
    const datePart = dateStr.includes('T') ? dateStr.split('T')[0] : dateStr
    return Temporal.PlainDate.from(datePart)
  } catch {
    return null
  }
}

/** Check whether the schedule sub-fields describe a recurring event. */
function isRecurring(fields: Partial<EventSchedule>): boolean {
  return !!fields.recurrenceType && SUPPORTED_FREQ.has(fields.recurrenceType)
}

/**
 * Expand exclusion date ranges into individual exDate entries for rrule-temporal.
 *
 * A range matches on the occurrence's local calendar day in the event's timezone,
 * so a DST transition cannot shift one out of its range. An omitted `endDate` is
 * the single day [startDate, startDate].
 */
function expandExclusionRanges(
  baseRule: ScheduleRule,
  exclusions: readonly ExclusionRange[],
  timezone: string,
): Temporal.ZonedDateTime[] {
  const exDates: Temporal.ZonedDateTime[] = []

  for (const exclusion of exclusions) {
    const startPlain = parseDateOnly(exclusion.startDate)
    if (!startPlain) continue

    const endPlain = exclusion.endDate ? parseDateOnly(exclusion.endDate) : startPlain
    if (!endPlain) continue

    // Create search window in the event's timezone: start-of-day to end-of-day
    const windowStart = startPlain.toZonedDateTime({
      timeZone: timezone,
      plainTime: new Temporal.PlainTime(0, 0, 0),
    })
    const windowEnd = endPlain.toZonedDateTime({
      timeZone: timezone,
      plainTime: new Temporal.PlainTime(23, 59, 59),
    })

    const occurrences = baseRule.between(windowStart, windowEnd, true)

    // Filter by comparing occurrence's local calendar day against the range
    for (const occ of occurrences) {
      const occDate = occ.toPlainDate()
      if (
        Temporal.PlainDate.compare(occDate, startPlain) >= 0 &&
        Temporal.PlainDate.compare(occDate, endPlain) <= 0
      ) {
        exDates.push(occ)
      }
    }
  }

  return exDates
}

/**
 * Build an RRuleTemporal instance from schedule sub-fields.
 *
 * For recurring events, returns a full rule with interval, weekdays,
 * monthly mode, ending conditions, and optional exclusion dates.
 *
 * For one-off events, returns a single-occurrence rule (FREQ=DAILY;COUNT=1)
 * for timezone-correct date handling. Exclusions are ignored for one-off events.
 *
 * Returns null only when firstDate is missing or invalid.
 */
export function buildRRuleTemporal(fields: Partial<EventSchedule>): ScheduleRule | null {
  if (!fields.firstDate) return null

  const timezone = fields.firstDate_tz || 'UTC'

  let dtstart: Temporal.ZonedDateTime
  try {
    dtstart = Temporal.Instant.from(fields.firstDate).toZonedDateTimeISO(timezone)
  } catch {
    return null
  }

  // Non-recurring: single occurrence for timezone-correct date handling
  if (!isRecurring(fields)) {
    return new RRuleTemporal({
      temporal: Temporal,
      freq: 'DAILY',
      dtstart,
      tzid: timezone,
      count: 1,
    })
  }

  // Recurring event — freq is already uppercase from stored field values
  const freq = fields.recurrenceType!

  // Build byDay/byMonthDay based on recurrence type
  let byDay: string[] | undefined
  let byMonthDay: number[] | undefined

  if (fields.recurrenceType === 'WEEKLY' && fields.weekdays && fields.weekdays.length > 0) {
    byDay = fields.weekdays
  }

  if (fields.recurrenceType === 'MONTHLY') {
    const monthlyMode = fields.monthlyMode || 'date'
    if (monthlyMode === 'date') {
      byMonthDay = [fields.monthDay ?? dtstart.day]
    } else {
      const weekNum = parseInt(fields.weekNumber || '1', 10)
      byDay = [`${weekNum}${fields.weekdayOfMonth || 'MO'}`]
    }
  }

  // Build ending conditions
  const endingType = fields.endingType || 'never'
  let count: number | undefined
  let until: Temporal.ZonedDateTime | undefined

  if (endingType === 'count' && fields.count && fields.count > 0) {
    count = fields.count
  } else if (endingType === 'until' && fields.untilDate) {
    const untilStr = fields.untilDate.includes('T')
      ? fields.untilDate.split('T')[0]
      : fields.untilDate
    if (untilStr) {
      const [uy, um, ud] = untilStr.split('-').map(Number)
      until = Temporal.ZonedDateTime.from({
        year: uy,
        month: um,
        day: ud,
        hour: 23,
        minute: 59,
        timeZone: timezone,
      })
    }
  }

  const interval = fields.interval ?? 1

  const options: RRuleOptions<Temporal.ZonedDateTime> = {
    temporal: Temporal,
    freq,
    dtstart,
    tzid: timezone,
    ...(interval > 1 && { interval }),
    ...(byDay && { byDay }),
    ...(byMonthDay && { byMonthDay }),
    ...(count !== undefined && { count }),
    ...(until && { until }),
  }

  const baseRule = new RRuleTemporal(options)

  // Apply exclusion date ranges for recurring events
  if (fields.exclusions && fields.exclusions.length > 0) {
    const exDateEntries = expandExclusionRanges(baseRule, fields.exclusions, timezone)
    if (exDateEntries.length > 0) {
      return baseRule.with({ exDate: exDateEntries })
    }
  }

  return baseRule
}

/**
 * afterRead hook: Compute iCalendar rule string from schedule sub-fields.
 *
 * Returns the full iCalendar string (DTSTART;TZID + RRULE + optional EXDATE)
 * for both recurring and one-off events, or null when firstDate is missing.
 */
export const computeIcalRule: FieldHook = ({ siblingData }) => {
  const fields = siblingData as Partial<EventSchedule>
  const rule = buildRRuleTemporal(fields)
  return rule ? rule.toString() : null
}

/**
 * afterRead hook: Compute next upcoming occurrences from schedule sub-fields.
 *
 * Up to `UPCOMING_COUNT` ISO 8601 UTC strings from now, and `[]` when the schedule
 * has none ahead of it. rrule-temporal's between() and all() drop exclusion dates
 * themselves, so nothing here filters them again.
 */
export const computeUpcomingDates: FieldHook = ({ siblingData }) =>
  upcomingOccurrences(siblingData as Partial<EventSchedule>, UPCOMING_COUNT)

/**
 * The next occurrence from now, as an ISO 8601 UTC string, or `null` when the
 * schedule has none ahead of it.
 */
export function nextOccurrence(fields: Partial<EventSchedule>): string | null {
  return upcomingOccurrences(fields, 1)[0] ?? null
}

/** Up to `limit` occurrences from now, as ISO 8601 UTC strings. */
function upcomingOccurrences(fields: Partial<EventSchedule>, limit: number): string[] {
  const rule = buildRRuleTemporal(fields)
  if (!rule) return []

  const now = new Date()

  if (isRecurring(fields)) {
    const endDate = new Date(now)
    endDate.setMonth(endDate.getMonth() + MAX_MONTHS_AHEAD)

    return rule
      .between(now, endDate, true)
      .slice(0, limit)
      .map((zdt) => new Date(zdt.epochMilliseconds).toISOString())
  }

  // One-off event: return the event date if it's in the future
  const dates = rule.all()
  if (dates.length > 0) {
    const utcMs = dates[0].epochMilliseconds
    if (utcMs > now.getTime()) {
      return [new Date(utcMs).toISOString()]
    }
  }

  return []
}

/**
 * End of the final occurrence's **local day**, as a UTC instant — or `null` when
 * the schedule has no last occurrence to speak of.
 *
 * Pure and deterministic (no `now`), which is what lets the stored
 * `schedule.lastDate` column be its DB-queryable projection.
 *
 * `null` means "never runs out" — an open-ended recurrence, or no usable `firstDate`.
 * Exclusions apply inside `buildRRuleTemporal`, so a trailing excluded one pulls the answer in.
 *
 * Local end-of-day (23:59:59.999 in `firstDate_tz`), not the occurrence's own start
 * time, so an event running *today* stays live until midnight in its own timezone.
 */
export function lastOccurrenceEnd(fields: Partial<EventSchedule>): string | null {
  const rule = buildRRuleTemporal(fields)
  if (!rule) return null

  // Read termination off the built rule, not the sub-fields: buildRRuleTemporal
  // only honours `count`/`until` under its own conditions (a positive count, a
  // parseable untilDate), so this cannot drift from them. Neither set means
  // open-ended, where `all()` would run to its iteration cap.
  const options = rule.options()
  if (options.count == null && options.until == null) return null

  const occurrences = rule.all()
  // An `until` that precedes `firstDate` yields no occurrences at all. The
  // schedule is still over — fall back to the start day so it reads as finished
  // rather than as never-ending, which would pin it to the map forever.
  const last = occurrences[occurrences.length - 1] ?? options.dtstart
  return endOfLocalDay(last)
}

/** The 23:59:59.999 instant of a zoned datetime's own local day, as ISO UTC. */
function endOfLocalDay(zdt: Temporal.ZonedDateTime): string {
  const endOfDay = zdt.with({
    hour: 23,
    minute: 59,
    second: 59,
    millisecond: 999,
    microsecond: 0,
    nanosecond: 0,
  })
  return new Date(endOfDay.epochMilliseconds).toISOString()
}

/**
 * beforeChange field hook for the stored `lastDate` column: recompute it from
 * the schedule's sub-fields on every write.
 *
 * Computed from `{ ...previousSiblingDoc, ...siblingData }`: a field `beforeChange`
 * hook receives only the incoming patch, and Payload materialises an empty `{}` for
 * a group the patch omits, so `siblingData` alone would NULL `lastDate` on every
 * unrelated write (the ExpireEvents job's `activityLog` patch, say). Merging makes
 * a partial patch recompute and an unrelated one a no-op. Spread, not deep merge:
 * an explicit `null` in the patch (a cleared `recurrenceType`) must win.
 */
export const computeLastDate: FieldHook = ({ previousSiblingDoc, siblingData }) =>
  lastOccurrenceEnd({ ...previousSiblingDoc, ...siblingData } as Partial<EventSchedule>)

/**
 * beforeChange field hook for the exclusions array.
 * Removes exclusion items whose effective end date (endDate or startDate for
 * single-date exclusions) is more than 1 day in the past (UTC).
 *
 * The 1-day grace period prevents premature cleanup near midnight.
 */
export const cleanupExpiredExclusions: FieldHook = ({ value }) => {
  if (!Array.isArray(value) || value.length === 0) return value

  const now = new Date()
  const gracePeriodMs = 24 * 60 * 60 * 1000 // 1 day

  return value.filter((item: ExclusionRange) => {
    const dateStr = item.endDate || item.startDate
    if (!dateStr) return true // Keep items without dates

    const parsed = parseDateOnly(dateStr)
    if (!parsed) return true // Keep unparseable items

    // Construct end-of-day UTC for the effective end date
    const endOfDayUtc = Date.UTC(parsed.year, parsed.month - 1, parsed.day, 23, 59, 59, 999)

    // Keep if within grace period: endOfDay + grace >= now
    return now.getTime() - endOfDayUtc <= gracePeriodMs
  })
}
