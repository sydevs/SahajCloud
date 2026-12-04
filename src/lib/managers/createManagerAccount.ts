import type { PayloadRequest } from 'payload'

import { describeValidationErrors, validationFieldErrors } from '@/lib/utilities/validationFailure'

/**
 * Open a manager account that grants nothing yet: `type: manager`, no roles,
 * no listing. Naming it on a region, event or page is what grants access, and
 * what queues its invitation (`loginPlugin`). The class import and the
 * pickers' `POST /api/managers/invite-by-email` both open accounts this way.
 *
 * ⚠ **Whether the address is usable is `Managers`' validator's to say**, so a
 * refused write comes back as its reasons, one per field, and any other
 * failure is thrown.
 */
export async function createManagerAccount(
  req: PayloadRequest,
  { email, name }: { email: string; name: string },
): Promise<{ id: number } | { refusals: string[] }> {
  try {
    const manager = await req.payload.create({
      collection: 'managers',
      data: { name, email, type: 'manager', roles: null },
      overrideAccess: true,
      depth: 0,
      select: { email: true },
      req,
    })
    return { id: manager.id }
  } catch (error) {
    const fields = validationFieldErrors(error)
    if (!fields) throw error
    return { refusals: describeValidationErrors(fields) }
  }
}
