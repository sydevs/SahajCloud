import { managersLogin } from '@/collections/Managers/login'
import { adminDocPath } from '@/lib/utilities/adminUrl'
import { getServerUrl } from '@/lib/utilities/serverUrl'
import { followLinkUrl, pageLinkUrl, signLinkToken } from '@/plugins/login'

/** A page the reminder's links land on, as a login-plugin link claim. */
type LandingPage = { label: string; to: string }

/**
 * The logged-out verify page (`/events/verify?link=`), whose `verifies` claim
 * lets the event's own manager verify in one click, or sign in to update the
 * details.
 */
async function verifyPageUrl({
  event,
  managerId,
  now,
  page,
  secret,
}: {
  event: { id: number }
  managerId: number
  now: Date
  page: LandingPage
  secret: string
}): Promise<string> {
  const link = await signLinkToken(
    {
      collection: managersLogin.slug as string,
      issuedAt: now.getTime(),
      userId: managerId,
      ...page,
      verifies: event.id,
    },
    secret,
    now,
  )
  return `${getServerUrl()}/events/verify?link=${encodeURIComponent(link)}`
}

/**
 * Every link one recipient's reminder carries: the answer, "Update the details"
 * straight to the class's admin page, and the class on the map through the
 * follow route, which confirms the address on the way.
 *
 * A region manager does not verify — they may lack the details — and their copy
 * renders no answer, so theirs is the same page link as "Update the details".
 *
 * ⚠ **No link here does anything on a `GET`.** Each page reads the link and
 * waits for a button's `POST`, so a mail scanner fetching every link in the
 * email verifies nothing and signs nobody in.
 */
export async function reminderLinks({
  event,
  eventUrl,
  managerId,
  now,
  role,
  secret,
}: {
  event: { id: number; title: string }
  /** The class's public page, or `null` while it is not on the map. */
  eventUrl: null | string
  managerId: number
  now: Date
  role: 'manager' | 'region'
  secret: string
}): Promise<{ eventUrl: null | string; updateUrl: string; verifyUrl: string }> {
  const page = { label: event.title, to: adminDocPath('events', event.id) }
  const updateUrl = await pageLinkUrl(managersLogin, managerId, page, secret, now)
  return {
    verifyUrl:
      role === 'manager' ? await verifyPageUrl({ event, managerId, now, page, secret }) : updateUrl,
    updateUrl,
    eventUrl: eventUrl
      ? await followLinkUrl(managersLogin, managerId, eventUrl, secret, now)
      : null,
  }
}
