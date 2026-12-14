/**
 * Every date and time shown to an English reader (`docs/stack.md`). One whose
 * language this is not is served per recipient by
 * `@/lib/notifications/registrationDetails`.
 *
 * ⚠ **House style is an `en-GB` date and an `en-US` clock** — the wording
 * these surfaces have always used, not a locale decision.
 *
 * ⚠ **UTC unless the caller names a zone**, {@link readerZone} for the
 * reader's own. Nothing here means "this process's zone", which on the server
 * is the container's: the same instant would read two ways (#1158).
 */

/**
 * A `Date`, an ISO string, or epoch milliseconds. A stored column's own `null`
 * is included so a caller renders an empty field without guarding it first.
 */
export type Instant = Date | number | string | null | undefined

/**
 * ⚠ `new Date(null)` is the epoch, not an invalid date, so null is refused
 * first. Every format answers `''` from here, where `Invalid Date` would read.
 */
const asDate = (value: Instant): Date | null => {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * ⚠ ICU emits U+202F (narrow no-break space) before AM/PM, which copies out of
 * a rendered time as a character nothing else in the line uses. Exported for
 * `@/lib/notifications/registrationDetails`, which renders one per locale.
 */
export const normalizeSpaces = (text: string): string => text.replace(/ /g, ' ')

const FORMATTERS = new Map<string, Intl.DateTimeFormat>()

/**
 * ⚠ **Constructing an `Intl.DateTimeFormat` is ~97% of a format's cost** —
 * 43.5 µs against 0.7 µs to format, on Node 22. The registrations CSV formats
 * twice per unpaginated row, so a thousand registrants rebuilt one formatter
 * for 87 ms. Two locales and the option sets below bound the key.
 */
function formatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`
  const held = FORMATTERS.get(key)
  if (held) return held

  const made = new Intl.DateTimeFormat(locale, options)
  FORMATTERS.set(key, made)
  return made
}

/** A full date, e.g. `Saturday, 19 July 2026`. UTC unless `timeZone` names one. */
export function formatLongDate(value: Instant, timeZone = 'UTC'): string {
  const date = asDate(value)
  if (!date) return ''
  return formatter('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date)
}

/** Compact date for a dense list, e.g. `5 Aug 2026`. UTC unless `timeZone` names one. */
export function formatShortDate(value: Instant, timeZone = 'UTC'): string {
  const date = asDate(value)
  if (!date) return ''
  return formatter('en-GB', { timeZone, day: 'numeric', month: 'short', year: 'numeric' }).format(
    date,
  )
}

/** The same date without its year, e.g. `5 Aug` — for a range that ends in one. */
export function formatDayMonth(value: Instant, timeZone = 'UTC'): string {
  const date = asDate(value)
  if (!date) return ''
  return formatter('en-GB', { timeZone, day: 'numeric', month: 'short' }).format(date)
}

/** The same date with the day it falls on, e.g. `Tue, 5 Aug` — one occurrence. */
export function formatWeekdayDate(value: Instant, timeZone = 'UTC'): string {
  const date = asDate(value)
  if (!date) return ''
  return formatter('en-GB', {
    timeZone,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(date)
}

/**
 * Date and clock together, e.g. `21 Jul 2026, 14:30` — a log line, or a
 * timestamp in a table.
 *
 * ⚠ **The clock is 24-hour here**, unlike {@link formatTimeOfDay}: a row
 * carrying a full date is read as a record rather than as an appointment, and
 * `14:30` sorts and scans where `2:30 PM` does not.
 */
export function formatDateTime(value: Instant, timeZone = 'UTC'): string {
  const date = asDate(value)
  if (!date) return ''
  return formatter('en-GB', { timeZone, dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

let resolvedReaderZone: string | undefined

/**
 * The zone the reader's own browser is in, resolved once — a row calling this
 * per line paid a whole formatter construction to read one string.
 *
 * ⚠ **A client surface only.** Everywhere else this is the container's zone,
 * which is the whole reason the formats here default to UTC instead.
 */
export function readerZone(): string {
  resolvedReaderZone ??= new Intl.DateTimeFormat().resolvedOptions().timeZone
  return resolvedReaderZone
}

/** A month's name alone, e.g. `November` — a heading, or a subject line. */
export function formatMonth(value: Instant, timeZone = 'UTC'): string {
  const date = asDate(value)
  if (!date) return ''
  return formatter('en-GB', { timeZone, month: 'long' }).format(date)
}

/** Wall-clock time in `timeZone`, e.g. `7:00 PM`. */
export function formatTimeOfDay(value: Instant, timeZone: string): string {
  const date = asDate(value)
  if (!date) return ''
  return normalizeSpaces(
    formatter('en-US', { timeZone, hour: 'numeric', minute: '2-digit', hour12: true }).format(date),
  )
}
