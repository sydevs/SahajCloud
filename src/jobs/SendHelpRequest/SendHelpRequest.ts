import type { TaskConfig } from 'payload'

import { sendUserMessage } from '@/lib/notifications/sendUserMessage'

/** The subject prefix: where the message came from, as a client's label would say. */
export const HELP_REQUEST_SOURCE = 'SahajCloud admin'

/**
 * Email a manager's "Need help?" message to the support inbox, with
 * `Reply-To` set to the manager, so answering it is pressing Reply.
 *
 * It replaced a bare `mailto:` link, which failed with "cannot compose an
 * email" on a device with no mail app set up and left the manager nothing to
 * copy. Queued by `POST /api/managers/help-request`, which answers at once;
 * a send that fails here throws, and the retries are what a mail outage gets.
 *
 * ⚠ **Not a `user-submissions` row, on purpose** (owner decision, 2026-12-02).
 * That intake would upsert the manager into `users` to give the email a
 * `Reply-To`, and screen them as a stranger. The message lives only in this
 * job's input, which `payload-jobs` keeps for its retention window — admin-only,
 * like every `payload-*` entity.
 *
 * The sender's name and address are the endpoint's to fill, from `req.user`,
 * never from the request body — so a message cannot claim another sender.
 */
export const SendHelpRequest: TaskConfig<'sendHelpRequest'> = {
  slug: 'sendHelpRequest',
  label: 'Send Help Request',
  retries: 3,
  inputSchema: [
    { name: 'senderName', type: 'text' },
    { name: 'senderEmail', type: 'text', required: true },
    { name: 'message', type: 'textarea', required: true },
    { name: 'path', type: 'text' },
    { name: 'locale', type: 'text' },
    { name: 'userAgent', type: 'text' },
    { name: 'receivedAt', type: 'text', required: true },
  ],
  handler: async ({ input, req }) => {
    const { senderName, senderEmail, message, path, locale, userAgent, receivedAt } = input

    await sendUserMessage({
      payload: req.payload,
      clientName: HELP_REQUEST_SOURCE,
      subject: senderName ? `Need help? — ${senderName}` : 'Need help?',
      answers: [
        ...(senderName ? [{ label: 'From', value: senderName }] : []),
        { label: 'Message', value: message },
      ],
      senderEmail,
      context: {
        path: path ?? undefined,
        locale: locale ?? undefined,
        userAgent: userAgent ?? undefined,
      },
      receivedAt,
    })

    return { output: {} }
  },
}
