/**
 * Send the manager-facing notification that a seeker registered for an event.
 *
 * Only the email channel is wired; a messaging channel (whatsapp/telegram/wechat)
 * is stub-logged exactly as the verification reminders' stub does — no new
 * channel work (#588). Deliberately *throws* on a real send failure so the
 * "a failed send must still return 201" policy stays at the call site, matching
 * `sendRegistrationConfirmation`.
 */

import type { RegistrationRecipient } from './types'
import type { Payload } from 'payload'

import { createElement } from 'react'

import { managersLogin } from '@/collections/Managers/login'
import { EventRegistrationEmail } from '@/emails/EventRegistrationEmail'
import { formatLongDate } from '@/lib/datetime'
import { adminDocPath } from '@/lib/utilities/adminUrl'
import { headerDisplayName, stripNewlines } from '@/lib/utilities/emailSafeText'
import type { Event } from '@/payload-types'
import { getEmailBrand, MANAGER_EMAIL_FROM, renderEmail } from '@/plugins/email'
import { pageLinkUrl } from '@/plugins/login'

export async function sendRegistrationNotification(args: {
  payload: Payload
  recipient: RegistrationRecipient
  event: Pick<Event, 'id' | 'label' | 'title'>
  registrantName: string
  registrantEmail: string
  /** Start of the session the registrant chose (ISO), when supplied. */
  startingAt?: string | null
  /** The zone `startingAt` reads in: the registration's own, else the event's. */
  timeZone?: string
  /** The registrant's answers to the event's registration questions. */
  answers?: { label: string; value: string }[]
  /** The registrant updated a registration they already held, rather than making one. */
  isUpdate?: boolean
}): Promise<void> {
  const {
    payload,
    recipient,
    event,
    registrantName,
    registrantEmail,
    startingAt,
    timeZone,
    answers,
    isUpdate = false,
  } = args

  if (recipient.channel !== 'email') {
    // Parity with the verification stub: no messaging transport is wired yet, so
    // log and move on rather than dropping the notification silently.
    payload.logger.warn({
      msg: `notifications: ${recipient.channel} channel not yet implemented — registration notification logged, not delivered`,
      channel: recipient.channel,
      destination: recipient.destination,
      eventId: event.id,
    })
    return
  }

  const brand = getEmailBrand('sahaj-atlas')
  // `label` is the name the admin lists, sorts and searches the class by, whatever language
  // the registrant read it in; `title` is computed per reader.
  const eventTitle =
    event.label || (typeof event.title === 'string' ? event.title : `Event #${event.id}`)
  const startDate = startingAt ? formatLongDate(startingAt, timeZone) || null : null

  await payload.sendEmail({
    to: recipient.destination,
    // Resend verifies senders per domain; the brand name carries the identity.
    from: `${headerDisplayName(brand.productName)} <${MANAGER_EMAIL_FROM}>`,
    // The body's whole purpose is a one-click welcome, so the mail client's own
    // Reply must reach the registrant too — not the shared sender address.
    ...(registrantEmail && { replyTo: registrantEmail }),
    // The event title is manager-authored free text; strip line breaks so it
    // can't inject a second header off the Subject line.
    subject: stripNewlines(
      isUpdate ? `Updated signup for ${eventTitle}` : `New signup for ${eventTitle}`,
    ),
    ...(await renderEmail(
      createElement(EventRegistrationEmail, {
        recipientName: recipient.name,
        eventTitle,
        registrantName,
        registrantEmail,
        startDate,
        answers,
        // A 30-day link that signs them in on the way, so a contact person who
        // has never used SahajCloud is not met by a sign-in form.
        signupsUrl: await pageLinkUrl(
          managersLogin,
          recipient.managerId,
          {
            label: `the signups for ${eventTitle}`,
            to: adminDocPath('events', event.id, 'registrations'),
          },
          payload.secret,
        ),
        isUpdate,
      }),
    )),
  })
}
