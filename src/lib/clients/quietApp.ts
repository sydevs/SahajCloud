import { addDays } from '@/lib/eventVerification/periods'

/**
 * How long an app's map may go unopened before anyone is asked about it. Two months, because a
 * small app has quiet weeks, and the question is only worth an email once it probably broke.
 */
export const APP_QUIET_DAYS = 60

/** Whether an app's map was last opened long enough ago to ask about. */
export const isQuiet = (lastSeen: string, now: Date): boolean =>
  new Date(lastSeen) < addDays(now, -APP_QUIET_DAYS)
