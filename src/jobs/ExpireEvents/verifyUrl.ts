import { managersLogin } from '@/collections/Managers/login'
import { adminDocPath } from '@/lib/utilities/adminUrl'
import { getServerUrl } from '@/lib/utilities/serverUrl'
import { followLinkUrl, pageLinkUrl, signLinkToken } from '@/plugins/login'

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
  // The event's own manager gets the logged-out verify page instead, whose
  // `verifies` claim is what lets one click confirm the class.
  const verifyLink =
    role === 'manager'
      ? await signLinkToken(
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
      : null
  return {
    verifyUrl: verifyLink
      ? `${getServerUrl()}/events/verify?link=${encodeURIComponent(verifyLink)}`
      : updateUrl,
    updateUrl,
    eventUrl: eventUrl
      ? await followLinkUrl(managersLogin, managerId, eventUrl, secret, now)
      : null,
  }
}
