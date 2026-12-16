/**
 * Send an admin-facing user message on a viewer's behalf (#632).
 *
 * **Throws on failure, deliberately.** Under #602 the reason was that nothing
 * was persisted, so the email was the entire deliverable and the endpoint owed
 * the caller a 502. What a failed send means is now the caller's to decide:
 * `deliverContact` catches it, records the stored row as `failed` so an admin
 * can see it, and rethrows to earn a retry, while
 * `POST /api/managers/help-request` answers its manager a 500, which is what
 * keeps the support address on their screen. Swallowing here would turn a
 * failed send into a silently "delivered" message.
 *
 * Same "policy stays at the call site" split as the registration notifications.
 */

import type { Payload } from 'payload'

import { createElement } from 'react'

import {
  buildUserMessageDetails,
  UserMessageEmail,
  type UserMessageContext,
  type UserMessageRow,
} from '@/emails/UserMessageEmail'
import { CONTACT_EMAIL } from '@/lib/contact'
import { headerDisplayName, stripNewlines } from '@/lib/utilities/emailSafeText'
import { getEmailBrand, MANAGER_EMAIL_FROM, renderEmail } from '@/plugins/email'

export interface SendUserMessageArgs {
  payload: Payload
  /** Name of the website or app the message came through — the subject prefix. */
  clientName: string
  /** What the details call it; see `buildUserMessageDetails`. */
  clientLabel?: string
  /** The sender's answers to the form's own questions, in authoring order. */
  answers: UserMessageRow[]
  /** The caller's label for this channel, e.g. `"Issue report"`. */
  subject: string
  /** The sender's address; becomes `Reply-To` when present. */
  senderEmail?: string
  /** Caller-supplied context rendered into the details block. */
  context?: UserMessageContext
  /** When the message was received (ISO 8601). */
  receivedAt: string
  /** Who reads it. Defaults to the system contact. */
  to?: string
}

export async function sendUserMessage(args: SendUserMessageArgs): Promise<void> {
  const { payload, clientLabel, clientName, answers, subject, senderEmail, context, receivedAt } =
    args
  const to = args.to?.trim() || CONTACT_EMAIL

  const brand = getEmailBrand()

  await payload.sendEmail({
    to,
    // Resend verifies senders per domain, so we can't send as the viewer. Their
    // address rides on `Reply-To` instead, which is what makes replying to this
    // email answer them directly.
    from: `${headerDisplayName(brand.productName)} <${MANAGER_EMAIL_FROM}>`,
    // Omit `replyTo` entirely when the sender left no address — an empty string
    // would be an invalid header, and Resend 422s on one.
    ...(senderEmail ? { replyTo: senderEmail } : {}),
    // Both halves are untrusted single-line text: the client name is
    // manager-authored, the subject is caller-supplied. Strip line breaks so
    // neither can start a second header.
    subject: stripNewlines(`[${clientName}] ${subject}`),
    ...(await renderEmail(
      createElement(UserMessageEmail, {
        answers,
        senderEmail,
        subject,
        brand,
        details: buildUserMessageDetails({ clientLabel, clientName, receivedAt, context }),
      }),
    )),
  })
}
