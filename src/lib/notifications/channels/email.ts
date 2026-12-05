import type { ReminderAudience, ReminderLevel, ReminderPayload, ResolvedRecipient } from '../types'
import type { Payload } from 'payload'

import { createElement } from 'react'

import { EventVerificationEmail } from '@/emails/EventVerificationEmail'
import { stripNewlines } from '@/lib/utilities/emailSafeText'
import { renderEmail } from '@/plugins/email'

/** A reminder's subject; the preview script prints the same one. */
export function subjectFor(
  level: ReminderLevel,
  audience: ReminderAudience,
  title: string,
): string {
  if (audience === 'region') {
    switch (level) {
      case 'expired':
        return `Taken off the map — a class in your region: ${title}`
      case 'urgent':
        return `Last notice — a class in your region: ${title}`
      default:
        return `A contact person isn't answering: ${title}`
    }
  }
  switch (level) {
    case 'due':
      return `Is your Sahaja Yoga class still running? ${title}`
    case 'escalated':
      return `Reminder: is your Sahaja Yoga class still running? ${title}`
    case 'urgent':
      return `Last reminder: is your Sahaja Yoga class still running? ${title}`
    case 'expired':
      return `Your class has been taken off the map: ${title}`
  }
}

/**
 * Email channel — renders the reminder template (branded `sahaj-atlas`, via
 * #483's `renderEmail`) and sends through the configured adapter
 * (Resend in production, Mailpit capture elsewhere).
 */
export async function sendEmailReminder(
  client: Payload,
  recipient: ResolvedRecipient,
  reminder: ReminderPayload,
): Promise<void> {
  // The template's props are `ReminderPayload` plus the greeting, so a spread
  // keeps a new reminder field from needing a line here as well.
  const { html, text } = await renderEmail(
    createElement(EventVerificationEmail, {
      ...reminder,
      name: recipient.manager.name || recipient.destination,
    }),
  )

  await client.sendEmail({
    to: recipient.destination,
    // A reply reaches the region manager above the event rather than the admin
    // inbox. Omitted entirely when there is none: an empty header value is
    // invalid, and Resend 422s on one.
    ...(reminder.regionManager && {
      replyTo: { name: reminder.regionManager.name, address: reminder.regionManager.email },
    }),
    subject: stripNewlines(subjectFor(reminder.level, reminder.audience, reminder.eventTitle)),
    html,
    text,
  })
}
