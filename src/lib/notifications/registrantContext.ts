import type { PayloadRequest } from 'payload'

import { submissionLocale } from '@/collections/UserSubmissions/submissionData'
import type { LocaleCode } from '@/lib/locales'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { Event, UserSubmission } from '@/payload-types'

import { EMAIL_CLIENT_SELECT, type EmailClient } from './sendRegistrationConfirmation'

/** Computed or internal columns no registrant reads, several of them costing a query each. */
const UNREAD_BY_REGISTRANTS = {
  activityLog: false,
  calendarFeedUrl: false,
  legacyData: false,
  offersMailingList: false,
  qualityReport: false,
  webPath: false,
  webUrl: false,
} as const

/** What every registrant email is built from. */
interface RegistrantContext {
  /** The class, read in the registrant's language. */
  event: Event
  /** The website or app they registered through, its logo populated. `null` for none. */
  client: EmailClient | null
  locale: LocaleCode
}

/**
 * Load what a registrant's mail is built from, or `null` where the class is gone or
 * trashed: nobody is mailed about a class that no longer exists.
 *
 * The one loader for the three registrant emails and the pages they link to, so none of them
 * can read the class in another language or leave the client's logo as a bare id.
 */
export async function loadRegistrantContext(
  req: PayloadRequest,
  registration: Pick<UserSubmission, 'client' | 'event' | 'submissionData'>,
): Promise<RegistrantContext | null> {
  const eventId = relationId(registration.event)
  if (eventId == null) return null

  const locale = submissionLocale(registration.submissionData)
  const event = await readEvent(req, eventId, locale)
  if (!event) return null

  return { event, client: await readClient(req, relationId(registration.client)), locale }
}

/** Memoized, so a sweep mailing fifty registrants who share a language reads the class once. */
function readEvent(
  req: PayloadRequest,
  eventId: number,
  locale: LocaleCode,
): Promise<Event | null> {
  return memoizeOnRequest(req, `registrantEvent:${eventId}:${locale}`, async () => {
    return (await req.payload.findByID({
      collection: 'events',
      id: eventId,
      depth: 0,
      overrideAccess: true,
      disableErrors: true,
      locale,
      select: UNREAD_BY_REGISTRANTS,
      // ⚠ A copy: Payload assigns the locale onto the request it is given, so the caller's
      // later work would otherwise run in this registrant's language.
      req: localeIsolatedReq(req),
    })) as Event | null
  })
}

/** Memoized for the same reason. */
async function readClient(
  req: PayloadRequest,
  clientId: number | null,
): Promise<EmailClient | null> {
  if (clientId == null) return null
  return memoizeOnRequest(req, `registrantClient:${clientId}`, async () => {
    return (await req.payload.findByID({
      collection: 'clients',
      id: clientId,
      // ⚠ `depth: 1` populates `logo`. A bare id falls back to We Meditate's logo.
      depth: 1,
      select: EMAIL_CLIENT_SELECT,
      overrideAccess: true,
      disableErrors: true,
      req,
    })) as EmailClient | null
  })
}
