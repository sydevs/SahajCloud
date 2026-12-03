import type { Endpoint } from 'payload'

import { z } from 'zod'

import { errorResponse, parseBody, requireActiveManager } from '@/lib/endpoints'
import { describeValidationErrors, validationFieldErrors } from '@/lib/utilities/validationFailure'
import { mayAssignManagers } from '@/plugins/access'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'

const bodySchema = z.object({
  // Lowercased because an auth collection lowercases `email` on write, so the
  // lookup must too. Whether the address is usable is `Managers`' validator's
  // to say, on the create, as it is for the class import.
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
 * The manager pickers' "Invite" option on `Regions.managers` and
 * `Events.manager`: finds the account an email belongs to, or creates one once
 * the caller supplies a name. It only hands back an id. The picker puts it in
 * the form, and the Save that follows is what assigns it — under the two field
 * locks — and what queues the invitation.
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
      limit: 1,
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
      const created = await req.payload.create({
        collection: 'managers',
        // No roles and no listing, so the account grants nothing until a Save
        // names it — which is also what sends the invitation (`loginPlugin`).
        data: { name, email, type: 'manager', roles: null } as never,
        overrideAccess: true,
        depth: 0,
        select: { email: true },
        req,
      })
      req.payload.logger.info({
        msg: 'managers/invite-by-email: account created',
        managerId: created.id,
        by: req.user!.id,
      })
      return Response.json({ status: 'created', id: created.id } satisfies InviteByEmailResponse, {
        status: 201,
      })
    } catch (error) {
      const fields = validationFieldErrors(error)
      if (fields) return errorResponse(describeValidationErrors(fields).join(' '), 400)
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
