import { addDays } from '@/lib/eventVerification/periods'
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
  return new Date(report.lastSeen) < addDays(now, -APP_QUIET_DAYS) ? report.lastSeen : null
}

/** What an app's map last told us: never opened, not for a long while, or working. */
export type AppStatus = 'quiet' | 'waiting' | 'working'

export function appStatus(report: ClientAppReport | null | undefined, now: Date): AppStatus {
  if (!report) return 'waiting'
  return appQuietSince(report, now) ? 'quiet' : 'working'
}
