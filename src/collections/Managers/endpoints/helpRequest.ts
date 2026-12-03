import type { Endpoint } from 'payload'

import { z } from 'zod'

import { HELP_MESSAGE_MAX } from '@/lib/contact'
import { errorResponse, parseBody, requireActiveManager } from '@/lib/endpoints'
import { sendUserMessage } from '@/lib/notifications/sendUserMessage'
import type { Manager } from '@/payload-types'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'

/** The subject prefix: where the message came from, as a client's label would say. */
export const HELP_REQUEST_SOURCE = 'SahajCloud admin'

/** Context is cut to this, never refused: it must not cost the manager their message. */
const CONTEXT_MAX = 2000

const context = z
  .string()
  .optional()
  .transform((value) => value?.slice(0, CONTEXT_MAX))

const bodySchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, { message: 'Write a message first.' })
    .max(HELP_MESSAGE_MAX, {
      message: `Keep the message to ${HELP_MESSAGE_MAX} characters or fewer.`,
    }),
  // The admin page the manager was on, and the admin locale: the reader's
  // context only, so neither is checked beyond its length.
  pageUrl: context,
  locale: context,
})

/**
 * POST /api/managers/help-request
 *
 * The "Need help?" form's send: emails the support inbox with `Reply-To` set to
 * the caller.
 *
 * Auth: intentionally NOT `requireActiveClient` — this serves a signed-in
 * admin-panel manager, never an API client, so it is absent from the OpenAPI
 * client spec like `set-project`. The sender is always `req.user`: the body
 * carries the message and context, never a name or an address.
 *
 * ⚠ **The send is inline**, as `issueMagicLink` sends from its own request path.
 * Queued, a failure lands out of sight after the manager has been told the
 * message is on its way; inline, the refusal reaches the form, which keeps the
 * support address and a Copy button in view until a send succeeds.
 */
export const helpRequest: Endpoint = {
  path: '/help-request',
  method: 'post',
  handler: async (req) => {
    const denied = requireActiveManager(req)
    if (denied) return denied
    const user = req.user as Manager

    const parsed = await parseBody(req, bodySchema)
    if (!parsed.ok) return parsed.response
    const { message, pageUrl, locale } = parsed.data

    try {
      const senderName = user.name.trim()
      await sendUserMessage({
        payload: req.payload,
        clientName: HELP_REQUEST_SOURCE,
        subject: senderName ? `Need help? — ${senderName}` : 'Need help?',
        answers: [
          ...(senderName ? [{ label: 'From', value: senderName }] : []),
          { label: 'Message', value: message },
        ],
        senderEmail: user.email,
        context: {
          hostUrl: pageUrl,
          locale,
          userAgent: req.headers.get('user-agent')?.slice(0, CONTEXT_MAX) || undefined,
        },
        receivedAt: new Date().toISOString(),
      })
    } catch (error) {
      reportHandlerFailure({
        error,
        extra: { managerId: user.id },
        handler: 'managers/help-request',
        logger: req.payload.logger,
        message: 'helpRequest: failed to send the help email',
        status: 500,
      })
      return errorResponse('Your message could not be sent.', 500)
    }

    return Response.json({ ok: true })
  },
}
