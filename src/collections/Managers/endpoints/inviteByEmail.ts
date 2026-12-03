import type { Endpoint } from 'payload'

import { z } from 'zod'

import { errorResponse, parseBody, requireActiveManager } from '@/lib/endpoints'
import { createManagerAccount } from '@/lib/managers/createManagerAccount'
import { mayAssignManagers } from '@/plugins/access'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'

const bodySchema = z.object({
  // Lowercased, as an auth collection stores it. Its validity is the create's
  // to judge (`createManagerAccount`).
  email: z.string().trim().toLowerCase().min(1).max(254),
  name: z.string().trim().min(1).max(200).optional(),
})

/** What the picker does next. A deactivated account answers 409 instead. */
export type InviteByEmailResponse =
  { status: 'existing'; id: number } | { status: 'needs-name' } | { status: 'created'; id: number }

export const DEACTIVATED_MESSAGE =
  'This person was deactivated by an admin, so they cannot be added here. Please contact an admin.'

/**
 * POST /api/managers/invite-by-email
 *
 * The manager pickers' "Invite" option: finds the account an email belongs
 * to, or opens one once the caller supplies a name, and hands back its id.
 * Assigning it is the form's Save, under the field locks (`docs/rules/access.md`).
 *
 * Auth: intentionally NOT `requireActiveClient`. An admin-panel manager is the
 * only caller, and `managers` sits in no project, so it has no OpenAPI entry.
 *
 * ⚠ **Its answer tells the caller whether the address already has an account**,
 * and that an existing one was deactivated (owner decision, 2026-12-02). The
 * account's other fields stay behind #908's locks: an existing id is all that
 * comes back, and the picker renders its `name`, which the caller reads anyway.
 */
export const inviteByEmail: Endpoint = {
  path: '/invite-by-email',
  method: 'post',
  handler: async (req) => {
    const denied = requireActiveManager(req)
    if (denied) return denied
    if (!(await mayAssignManagers(req))) {
      return errorResponse('You are not allowed to perform this action.', 403)
    }

    const parsed = await parseBody(req, bodySchema)
    if (!parsed.ok) return parsed.response
    const { email, name } = parsed.data

    const { docs } = await req.payload.find({
      collection: 'managers',
      where: { email: { equals: email } },
      // `email` is unique, so this is one row or none.
      pagination: false,
      depth: 0,
      overrideAccess: true,
      select: { type: true },
      req,
    })
    const existing = docs[0]
    if (existing) {
      if (existing.type === 'inactive') return errorResponse(DEACTIVATED_MESSAGE, 409)
      return Response.json({ status: 'existing', id: existing.id } satisfies InviteByEmailResponse)
    }

    if (!name) return Response.json({ status: 'needs-name' } satisfies InviteByEmailResponse)

    try {
      const opened = await createManagerAccount(req, { email, name })
      if ('refusals' in opened) return errorResponse(opened.refusals.join(' '), 400)
      req.payload.logger.info({
        msg: 'managers/invite-by-email: account created',
        managerId: opened.id,
        by: req.user!.id,
      })
      return Response.json({ status: 'created', id: opened.id } satisfies InviteByEmailResponse, {
        status: 201,
      })
    } catch (error) {
      reportHandlerFailure({
        error,
        extra: { by: req.user!.id },
        handler: 'managers/invite-by-email',
        logger: req.payload.logger,
        message: 'inviteByEmail: failed to create the manager',
        status: 500,
      })
      return errorResponse('Failed to invite this person.', 500)
    }
  },
}
