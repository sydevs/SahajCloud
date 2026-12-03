import type { Endpoint } from 'payload'

import { z } from 'zod'

import { errorResponse, parseBody, requireActiveManager } from '@/lib/endpoints'
import { runQueueSoon } from '@/lib/jobs/runQueueSoon'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'

/** The longest message accepted — the contact intake's own cap on a message. */
export const HELP_MESSAGE_MAX = 5000

/** A user agent is context, not content: anything past this is cut, not refused. */
const USER_AGENT_MAX = 500

const bodySchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, { message: 'Write a message first.' })
    .max(HELP_MESSAGE_MAX, { message: `Keep the message under ${HELP_MESSAGE_MAX} characters.` }),
  // The admin page the manager was on, and the admin locale — both for the
  // reader's context only, so neither is checked beyond its length.
  path: z.string().max(2000).optional(),
  locale: z.string().max(20).optional(),
})

/**
 * POST /api/managers/help-request
 *
 * The "Need help?" form's send: queues `sendHelpRequest`, which emails the
 * support inbox with `Reply-To` set to the caller, and answers at once.
 *
 * Auth: intentionally NOT `requireActiveClient` — this serves a signed-in
 * admin-panel manager, never an API client, so it is absent from the OpenAPI
 * client spec like `set-project`. The sender is always `req.user`: the body
 * carries the message and context, never a name or an address.
 */
export const helpRequest: Endpoint = {
  path: '/help-request',
  method: 'post',
  handler: async (req) => {
    const denied = requireActiveManager(req)
    if (denied) return denied

    const parsed = await parseBody(req, bodySchema)
    if (!parsed.ok) return parsed.response
    const { message, path, locale } = parsed.data

    const user = req.user as { id: number | string; name?: string | null; email?: string | null }
    if (!user.email) return errorResponse('Your account has no email address to reply to.', 400)

    try {
      // No `req`: there is no transaction to join, so the row is visible to
      // the run below as soon as this returns.
      await req.payload.jobs.queue({
        task: 'sendHelpRequest',
        queue: 'default',
        input: {
          senderName: user.name?.trim() || undefined,
          senderEmail: user.email,
          message,
          path,
          locale,
          userAgent: req.headers.get('user-agent')?.slice(0, USER_AGENT_MAX) || undefined,
          receivedAt: new Date().toISOString(),
        },
      })
    } catch (error) {
      reportHandlerFailure({
        error,
        extra: { managerId: user.id },
        handler: 'managers/help-request',
        logger: req.payload.logger,
        message: 'helpRequest: failed to queue the help email',
        status: 500,
      })
      return errorResponse('Your message could not be sent.', 500)
    }

    runQueueSoon({
      payload: req.payload,
      queue: 'default',
      label: 'helpRequest',
      context: { managerId: user.id },
    })

    return Response.json({ ok: true, replyTo: user.email })
  },
}
