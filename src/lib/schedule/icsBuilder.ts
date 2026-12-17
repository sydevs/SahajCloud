/**
 * Build a downloadable iCalendar (RFC 5545) document for an Event.
 *
 * `computeIcalRule` exposes a DTSTART/RRULE/EXDATE *fragment* on the schedule
 * field, but a calendar client needs the full `VCALENDAR` envelope. This module
 * wraps it, deriving every recurrence value from `buildRRuleTemporal()` so
 * timezone, `COUNT`/`UNTIL` bounds and `EXDATE` exclusions have exactly one
 * source of truth.
 *
 * @see https://icalendar.org/iCalendar-RFC-5545/
 */

import type { ICalRepeatingOptions } from 'ical-generator'

import { Temporal } from '@js-temporal/polyfill'
import { getVtimezoneComponent } from '@touch4it/ical-timezones'
import ical, { ICalEventRepeatingFreq, ICalEventStatus, ICalWeekday } from 'ical-generator'

import { stripNewlines } from '@/lib/utilities/emailSafeText'
import type { EventSchedule } from '@/types/schedule'

import { buildRRuleTemporal } from './scheduleHooks'

// Re-exported so a caller setting `status` does not have to reach past this
// module into the generator to name the one value it may pass.
export { ICalEventStatus }

/** Fallback duration when an event declares no `endTime`. */
const DEFAULT_DURATION_MINUTES = 60

/** `BYDAY` entries may carry an occurrence prefix, e.g. `3TU` = third Tuesday. */
const PREFIXED_WEEKDAY = /^(-?\d+)?([A-Z]{2})$/

export interface EventCalendarInput {
  /** Event title — becomes `SUMMARY`. */
  title: string
  /** Structured schedule sub-fields; the recurrence is derived from these. */
  schedule: Partial<EventSchedule>
  /** Physical address or joining URL — becomes `LOCATION`. */
  location?: string | null
  /** Plain-text description — becomes `DESCRIPTION`. */
  description?: string | null
  /** Canonical link for the event — becomes `URL`. */
  url?: string | null
  /**
   * Stable identifier for the series. Reusing it across sends lets a calendar
   * client update the existing entry instead of creating a duplicate.
   */
  uid?: string | null
  /**
   * How often a subscribing client should re-fetch, in seconds — emitted as
   * both `REFRESH-INTERVAL` and `X-PUBLISHED-TTL`.
   *
   * ⚠ **A hint, never a guarantee.** Apple's interval is a user setting, Google
   * publishes none, and `[MS-OXCICAL]` says an importer SHOULD ignore it.
   */
  ttl?: number | null
  /** `STATUS` — `CANCELLED` is how a subscribed client clears a withdrawn class. */
  status?: ICalEventStatus | null
  /**
   * `SEQUENCE` — a revision counter. A client ignores a revision that is not
   * strictly higher than the one it holds, so a cancellation must outrank the
   * live document it replaces.
   */
  sequence?: number | null
  /** `LAST-MODIFIED`. */
  lastModified?: Date | string | null
}

/**
 * Split ical-generator's `byDay` + `bySetPos` out of iCalendar `BYDAY` values.
 *
 * `rrule-temporal` keeps the RFC's prefixed form (`['3TU']`), but
 * ical-generator validates `byDay` against a bare two-letter enum and throws on
 * a prefix. Monthly "third Tuesday" rules therefore have to be split.
 */
function splitByDay(byDay: string[]): Pick<ICalRepeatingOptions, 'byDay' | 'bySetPos'> {
  const days: ICalWeekday[] = []
  const positions = new Set<number>()

  for (const entry of byDay) {
    const match = PREFIXED_WEEKDAY.exec(entry)
    if (!match) continue
    const [, prefix, weekday] = match
    days.push(weekday.toLowerCase() as ICalWeekday)
    if (prefix) positions.add(Number(prefix))
  }

  return {
    byDay: days,
    // `bySetPos` is only valid alongside `byDay`, and only when a prefix existed.
    ...(positions.size > 0 && days.length > 0 && { bySetPos: [...positions] }),
  }
}

/**
 * Resolve the event's end as a Temporal instant.
 *
 * `endTime` is a same-day `HH:MM` local wall-clock string; anything missing or
 * malformed falls back to a fixed duration so the VEVENT always has a DTEND.
 */
function resolveEnd(start: Temporal.ZonedDateTime, endTime: string | null | undefined) {
  const match = endTime?.match(/^(\d{1,2}):(\d{2})$/)
  if (match) {
    const hour = Number(match[1])
    const minute = Number(match[2])
    // The Events schema validates endTime to 00:00–23:59, but this builder also
    // serves imported rows that skipped it. An out-of-range value makes
    // `start.with(...)` throw past the send's best-effort boundary, suppressing
    // the *whole* confirmation email rather than just the attachment.
    if (hour <= 23 && minute <= 59) {
      const candidate = start.with({ hour, minute, second: 0 })
      // A wall-clock end at or before the start is data we can't interpret as
      // same-day; fall back rather than emit a negative-length event.
      if (Temporal.ZonedDateTime.compare(candidate, start) > 0) return candidate
    }
  }
  return start.add({ minutes: DEFAULT_DURATION_MINUTES })
}

/**
 * Build the `VCALENDAR` document for an event, or `null` when the schedule has
 * no usable `firstDate` (the one case `buildRRuleTemporal` cannot resolve).
 */
export function buildEventCalendar(input: EventCalendarInput): string | null {
  const schedule = input.schedule

  const rule = buildRRuleTemporal(schedule)
  if (!rule) return null

  const options = rule.options()
  const start = options.dtstart
  const timezone = options.tzid || 'UTC'
  const isRecurring = Boolean(schedule.recurrenceType)

  const calendar = ical({
    // ical-generator escapes the VEVENT TEXT fields (SUMMARY / LOCATION /
    // DESCRIPTION), but NOT the calendar-level `name` (`NAME` / `X-WR-CALNAME`), so a
    // title with a raw CR/LF injects real calendar lines — a `BEGIN:VALARM` component,
    // say. This is the one unescaped sink.
    name: stripNewlines(input.title),
    prodId: '//Sahaj Cloud//Events//EN',
    // `name: null`, not the event's zone: ical-generator renders DTSTAMP and
    // LAST-MODIFIED through the CALENDAR zone; a non-null value drops their `Z` and
    // reads the hours off the host clock (#1158). It still emits a per-event
    // VTIMEZONE for DTSTART's TZID — without one Apple floats a class off DST.
    timezone: { name: null, generator: getVtimezoneComponent },
    ...(input.ttl != null && { ttl: input.ttl }),
  })

  const event = calendar.createEvent({
    start,
    end: resolveEnd(start, schedule.endTime),
    timezone,
    summary: input.title,
    ...(input.location && { location: input.location }),
    ...(input.description && { description: input.description }),
    ...(input.url && { url: input.url }),
    ...(input.uid && { id: input.uid }),
    ...(input.status && { status: input.status }),
    ...(input.sequence != null && { sequence: input.sequence }),
    ...(input.lastModified && { lastModified: input.lastModified }),
  })

  // A one-off event is modelled internally as FREQ=DAILY;COUNT=1 so that
  // timezone handling is shared — but emitting that RRULE would make a single
  // class look like a series in the client. Leave it as a plain VEVENT.
  if (isRecurring) {
    event.repeating({
      freq: options.freq as ICalEventRepeatingFreq,
      ...(options.interval && options.interval > 1 && { interval: options.interval }),
      ...(options.byDay?.length && splitByDay(options.byDay)),
      ...(options.byMonthDay?.length && { byMonthDay: options.byMonthDay }),
      ...(options.count && { count: options.count }),
      ...(options.until && { until: options.until }),
      // Structured `exclude` with the event timezone set yields `EXDATE;TZID=…`.
      // `RRuleTemporal.toString()` emits UTC instead, which often fails to match a
      // TZID-local series, leaving a cancelled session showing in the client.
      ...(options.exDate?.length && { exclude: options.exDate }),
    })
  }

  return calendar.toString()
}
