import { rawTimeZones } from '@vvo/tzdb'
import { defaultTimezones } from 'payload/shared'

import type { SupportedTimezones } from '@/payload-types'

export interface TimezoneOption {
  label: string
  value: string
}

/**
 * The full IANA timezone set, sourced deterministically from the **pinned**
 * `@vvo/tzdb` package (its bundled tz database). We do NOT use
 * `Intl.supportedValuesOf('timeZone')`: every `timezone: true` companion field
 * bakes a Postgres enum from this list,
 * so it MUST be identical on the machine that generates the migration and on
 * every runtime — and `Intl` varies with the host's ICU version (e.g.
 * `Asia/Calcutta` vs `Asia/Kolkata`). A pinned package is identical everywhere.
 *
 * Built once at module load: Payload's curated `defaultTimezones` claim their
 * friendly labels first, then every `@vvo/tzdb` zone **and its aliases** — so
 * legacy IANA names the Atlas data uses (`Europe/Kiev`, `Australia/Melbourne`,
 * `America/Belem`, …) resolve, not just the canonical `Europe/Kyiv` /
 * `Australia/Sydney`. Only a bump that adds or drops a zone widens the enums.
 *
 * ⚠ **The order is schema too, so take it from neither the host nor the clock**
 * (#722), nor from the tzdb data. The finished list is keyed on each value's own
 * name, which neither a standard-offset change nor a promotion out of a `group`
 * can move (#1405). The zone sort below no longer decides that order: it decides
 * which zone's `rawFormat` labels a value two zones both claim — none do at this
 * pin, 106 did at the one before. Read the static `rawTimeZones`:
 * `getTimeZones()` sorts on `currentTimeOffsetInMinutes`, which every DST
 * boundary moves, and resolves each zone through `Intl`, silently dropping any
 * the host's ICU cannot format.
 *
 * `tests/unit/timezone-options.spec.ts` pins both membership and order.
 */
export const SUPPORTED_TIMEZONES: TimezoneOption[] = (() => {
  const byValue = new Map<string, TimezoneOption>()
  // `@vvo/tzdb` omits plain `UTC`; seed it as a first-class option.
  byValue.set('UTC', { label: '(UTC+00:00) Coordinated Universal Time', value: 'UTC' })
  for (const { label, value } of defaultTimezones) {
    if (!byValue.has(value)) byValue.set(value, { label, value })
  }
  // Compare code units, never `localeCompare` — collation varies with the host's
  // ICU version, the same dependency this module exists to avoid.
  const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  const zones = [...rawTimeZones].sort(
    (a, b) => a.rawOffsetInMinutes - b.rawOffsetInMinutes || byName(a.name, b.name),
  )
  for (const zone of zones) {
    for (const value of [zone.name, ...zone.group]) {
      if (!byValue.has(value)) byValue.set(value, { label: zone.rawFormat, value })
    }
  }
  // `@vvo/tzdb` also omits the POSIX `Etc/GMT*` zones (the Atlas registrations
  // carry e.g. `Etc/GMT-3`). Add the full range. POSIX inverts the sign in the
  // **name**: `Etc/GMT-3` is UTC+3. So the loop counter names the zone and its
  // negation is the real offset the label states (#729).
  for (let posix = -14; posix <= 12; posix++) {
    const value = posix === 0 ? 'Etc/GMT' : `Etc/GMT${posix < 0 ? posix : `+${posix}`}`
    const utcOffset = -posix
    const sign = utcOffset >= 0 ? '+' : '-'
    const hh = String(Math.abs(utcOffset)).padStart(2, '0')
    if (!byValue.has(value)) byValue.set(value, { label: `(UTC${sign}${hh}:00) ${value}`, value })
  }
  return [...byValue.values()].sort((a, b) => byName(a.value, b.value))
})()

/**
 * The lookup behind `isSupportedTimezone`, built once at load.
 *
 * ⚠ **Never trim or case-fold here.** Callers hand this very different strings —
 * a volunteer's CSV cell, an Atlas dump, a geocoder's answer — and a predicate
 * that quietly normalised would make the two halves of a narrowing disagree
 * about what the stored value is.
 */
const SUPPORTED_TIMEZONE_VALUES = new Set<string>(SUPPORTED_TIMEZONES.map(({ value }) => value))

/**
 * Whether `firstDate_tz` and every other `timezone: true` companion can store
 * this zone.
 *
 * The columns are Postgres enums baked from `SUPPORTED_TIMEZONES` above, and
 * `SupportedTimezones` is generated from the same list — so this is the one test
 * that cannot disagree with either. What a caller does with a `false` is its own
 * policy: the Atlas seed substitutes `UTC` and warns, the bulk import reports
 * the row.
 */
export function isSupportedTimezone(value: string): value is SupportedTimezones {
  return SUPPORTED_TIMEZONE_VALUES.has(value)
}
