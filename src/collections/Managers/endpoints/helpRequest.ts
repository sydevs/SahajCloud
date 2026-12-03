import type { Endpoint } from 'payload'

import { z } from 'zod'

import { errorResponse, parseBody, requireActiveManager } from '@/lib/endpoints'
import { runQueueSoon } from '@/lib/jobs/runQueueSoon'
import type { Manager } from '@/payload-types'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'

const MESSAGE_MAX = 5000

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
    .max(MESSAGE_MAX, { message: `Keep the message under ${MESSAGE_MAX} characters.` }),
  // The admin page the manager was on, and the admin locale: the reader's
  // context only, so neither is checked beyond its length.
  path: context,
  locale: context,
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
    const user = req.user as Manager

    const parsed = await parseBody(req, bodySchema)
    if (!parsed.ok) return parsed.response
    const { message, path, locale } = parsed.data

    try {
      // No `req`: there is no transaction to join, so the row is visible to
      // the run below as soon as this returns.
      await req.payload.jobs.queue({
        task: 'sendHelpRequest',
        queue: 'default',
        input: {
          senderName: user.name.trim() || undefined,
          senderEmail: user.email,
          message,
          path,
          locale,
          userAgent: req.headers.get('user-agent')?.slice(0, CONTEXT_MAX) || undefined,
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

    return Response.json({ ok: true })
  },
}
