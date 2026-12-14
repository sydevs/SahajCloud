/**
 * Every date and time this app shows a reader whose language is English —
 * the admin panel, manager mail, and the digests (`docs/stack.md`).
 *
 * ⚠ **House style is a date in `en-GB` and a clock time in `en-US`**, so
 * `21 Jul 2026` and `7:00 PM`. The split is not a locale decision: it is the
 * wording these surfaces have always used, and `en-GB` renders a 24-hour clock
 * while `en-US` renders a day-month-year date the other way round.
 *
 * A reader whose language this is **not** is served by
 * `@/lib/notifications/registrationDetails`, which resolves the locale and the
 * event's zone per recipient. Nothing here takes a locale.
 *
 * Every function answers `''` for an unparseable instant, because each one
 * renders into a sentence a reader sees, and `Invalid Date` is worse there than
 * a gap. A caller wanting its own fallback writes `format…(iso) || fallback`.
 *
 * ⚠ **Every function reads UTC unless its caller names a zone, and a caller
 * that wants the reader's own names {@link readerZone}.** There is no spelling
 * that means "whatever zone this process is in": that is the container's zone
 * on the server — UTC on Railway, `Asia/Tokyo` in the test lanes — so a date
 * taking it renders differently from one place to the next (#1158).
 */

/**
 * A `Date`, an ISO string, or epoch milliseconds. A stored column's own
 * `null` is included so a caller renders an empty field without guarding it
 * first.
 */
export type Instant = Date | number | string | null | undefined

/** ⚠ `new Date(null)` is the epoch, not an invalid date, so null is refused first. */
const asDate = (value: Instant): Date | null => {
  if (value === null || value === undefined || value === '') return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/**
 * ICU emits U+202F (narrow no-break space) before AM/PM, which copies out of
 * the admin panel and into an email as a character nothing else in the line
 * uses.
 */
const normalizeSpaces = (text: string): string => text.replace(/ /g, ' ')

/** A full date, e.g. `Saturday, 19 July 2026`. UTC unless `timeZone` names one. */
export function formatLongDate(value: Instant, timeZone = 'UTC'): string {
  const date = asDate(value)
  if (!date) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(date)
}

/** Compact date for a dense list, e.g. `5 Aug 2026`. UTC unless `timeZone` names one. */
export function formatShortDate(value: Instant, timeZone = 'UTC'): string {
  return dayMonth(value, timeZone, true)
}

/** The same date without its year, e.g. `5 Aug` — for a range that ends in one. */
export function formatDayMonth(value: Instant, timeZone = 'UTC'): string {
  return dayMonth(value, timeZone, false)
}

function dayMonth(value: Instant, timeZone: string, withYear: boolean): string {
  const date = asDate(value)
  if (!date) return ''
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'short',
    ...(withYear ? { year: 'numeric' } : {}),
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
  return new Intl.DateTimeFormat('en-GB', {
    timeZone,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(date)
}

/**
 * The zone the reader's own browser is in.
 *
 * ⚠ **A client surface only.** Everywhere else this is the container's zone,
 * which is the whole reason the functions below default to UTC instead.
 */
export const readerZone = (): string => new Intl.DateTimeFormat().resolvedOptions().timeZone

/** A month's name alone, e.g. `November` — a heading, or a subject line. */
export function formatMonth(value: Instant, timeZone = 'UTC'): string {
  const date = asDate(value)
  if (!date) return ''
  return new Intl.DateTimeFormat('en-GB', { timeZone, month: 'long' }).format(date)
}

/** Wall-clock time in `timeZone`, e.g. `7:00 PM`. */
export function formatTimeOfDay(value: Instant, timeZone: string): string {
  const date = asDate(value)
  if (!date) return ''
  return normalizeSpaces(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    }).format(date),
  )
}
