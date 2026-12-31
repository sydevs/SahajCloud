import type { Payload, PayloadRequest } from 'payload'

import type { EventDetails } from '@/emails/EventVerificationEmail'
import { formatDayMonth, formatLongDate, formatShortDate, formatTimeOfDay } from '@/lib/datetime'
import { asNotificationLog } from '@/lib/eventVerification/log'
import type { LocaleCode } from '@/lib/locales'
import { activeRegistrationWhere } from '@/lib/registrations/active'
import { recurrencePhrase } from '@/lib/schedule/summary'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { Event } from '@/payload-types'

const DAY_MS = 24 * 60 * 60 * 1000
const RECENT_REGISTRATION_DAYS = 30

type Address = NonNullable<Event['address']>
type Schedule = NonNullable<Event['schedule']>

/**
 * What a seeker can reach on the listing — name, phone and email, one line
 * each — or none when it shows no phone or email: contact turned off, or
 * neither filled in. Every manager email's "Seekers can reach" row, so the
 * welcome and the monthly check say the same thing.
 */
export function seekerContactLines(
  event: Pick<Event, 'allowContact' | 'contactEmail' | 'contactName' | 'contactPhone'>,
): string[] {
  if (!event.allowContact || !(event.contactPhone?.trim() || event.contactEmail?.trim())) {
    return []
  }
  return [event.contactName, event.contactPhone, event.contactEmail]
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
}

/**
 * The class as a reader of `locale` sees it: `title`, `description`, `venueName` and `room`
 * are stored once per offered language, and the street and town are localized.
 *
 * ⚠ The request is copied because `createLocalReq` assigns the locale onto the one it is
 * given, so without the copy every later step of the caller's own work runs in this reader's
 * language (`src/collections/AGENTS.md`).
 *
 * Memoized per request and language, so a sweep mailing fifty registrants who share one
 * reads the class once.
 */
export function readEventForLocale(
  req: PayloadRequest,
  eventId: number,
  locale: LocaleCode,
): Promise<Event | null> {
  return memoizeOnRequest(req, `eventForLocale:${eventId}:${locale}`, async () => {
    return (await req.payload.findByID({
      collection: 'events',
      id: eventId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
      locale,
      req: localeIsolatedReq(req),
    })) as Event | null
  })
}

/** One-line address: street, room, city, region, "country postCode". */
export function addressOneLine(address: Address): string {
  const countryLine = [address.country, address.postCode].filter(Boolean).join(' ')
  return [address.street, address.room, address.city, address.region, countryLine]
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(', ')
}

/** One-line schedule, e.g. "Every week on Saturday at 9:26 AM". */
export function scheduleOneLine(schedule: Schedule | null | undefined): string {
  if (!schedule?.firstDate) return ''
  // `firstDate_tz` is a curated enum (no UTC); widen to string for the fallback.
  const tz: string = schedule.firstDate_tz || 'UTC'
  const time = formatTimeOfDay(schedule.firstDate, tz)

  if (!schedule.recurrenceType) {
    const date = formatLongDate(schedule.firstDate, tz)
    return time ? `${date} at ${time}` : date
  }

  const phrase = recurrencePhrase(schedule)
  return [phrase, time ? `at ${time}` : ''].filter(Boolean).join(' ')
}

/** Formatted scheduled-break lines, e.g. "Diwali break: 21 Jul – 23 Jul 2026". */
function formatBreaks(schedule: Schedule | null | undefined): string[] {
  return (schedule?.exclusions ?? [])
    .map((exclusion) => {
      const start = formatDayMonth(exclusion?.startDate)
      const end = formatShortDate(exclusion?.endDate)
      if (!start && !end) return ''
      const range = end && end !== start ? `${start} – ${end}` : start || end
      return exclusion?.reason ? `${exclusion.reason}: ${range}` : range
    })
    .filter(Boolean)
}

/** Coarse human duration since `fromIso`, e.g. "3 months" / "5 weeks". */
export function humanDurationSince(fromIso: string, now: Date): string {
  const ms = now.getTime() - new Date(fromIso).getTime()
  if (Number.isNaN(ms) || ms < 0) return ''
  const days = Math.floor(ms / DAY_MS)
  if (days >= 60) return `${Math.round(days / 30)} months`
  if (days >= 14) return `${Math.round(days / 7)} weeks`
  if (days >= 1) return `${days} day${days === 1 ? '' : 's'}`
  return 'less than a day'
}

/**
 * Build the summary an event reminder email shows so the manager can verify
 * the key facts at a glance: title, location (address one-line, or the online
 * URL), schedule, contact, scheduled breaks, and — only when there are any —
 * registrations in the last 30 days.
 */
export async function buildEventEmailDetails(args: {
  payload: Payload
  event: Event
  req?: PayloadRequest
}): Promise<EventDetails> {
  const { payload, event, req } = args
  const isOnline = event.eventType === 'online'

  let recentRegistrations: number | undefined
  try {
    const cutoff = new Date(Date.now() - RECENT_REGISTRATION_DAYS * DAY_MS).toISOString()
    const { totalDocs } = await payload.count({
      collection: 'user-submissions',
      where: {
        and: [
          activeRegistrationWhere,
          { event: { equals: event.id } },
          { createdAt: { greater_than_equal: cutoff } },
        ],
      },
      overrideAccess: true,
      req,
    })
    recentRegistrations = totalDocs > 0 ? totalDocs : undefined
  } catch {
    recentRegistrations = undefined
  }

  const breaks = formatBreaks(event.schedule)
  const verifiedAt = asNotificationLog(event.activityLog).find(
    (entry) => entry.kind === 'verification',
  )?.at

  return {
    title: typeof event.title === 'string' ? event.title : `Event #${event.id}`,
    locationLabel: isOnline ? 'Online' : 'Address',
    location: isOnline ? (event.onlineUrl ?? '') : addressOneLine(event.address ?? {}),
    schedule: scheduleOneLine(event.schedule),
    contact: seekerContactLines(event),
    breaks: breaks.length > 0 ? breaks : undefined,
    lastVerified: verifiedAt ? formatLongDate(verifiedAt) : 'Never',
    recentRegistrations,
  }
}
