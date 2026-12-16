import type { ClientAppReport } from '@/payload-types'

/**
 * How long an app's map may go unopened before anyone is asked about it. Two months, because a
 * small app has quiet weeks, and the question is only worth an email once it probably broke.
 */
export const APP_QUIET_DAYS = 60

/** When the map was last opened, once that is long enough ago to ask about; else `null`. */
export function appQuietSince(
  report: ClientAppReport | null | undefined,
  now: Date,
): string | null {
  if (!report) return null
  const quietFrom = now.getTime() - APP_QUIET_DAYS * 24 * 60 * 60 * 1000
  return Date.parse(report.lastSeen) < quietFrom ? report.lastSeen : null
}
