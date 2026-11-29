import type { CollectionBeforeValidateHook } from 'payload'

import { APIError } from 'payload'

import { isAdminManager, isManager } from '@/plugins/access'

/**
 * Atlas region managers may only create regions inside their owned subtree —
 * i.e. as a child of a region they own. The access grant (`regionSubtreeAccess`) already
 * validates a chosen `parent` against that subtree, but the create-capability
 * check can't tell "opening the create form" (no parent yet) from a rootless
 * submit, so it has to allow the parentless case. This hook closes that gap: it
 * runs only on real writes (never during permission/capability checks), so it
 * can reject a parentless create outright.
 *
 * Admins create regions anywhere — including root countries — so they're let
 * through explicitly up front. Beyond admins, only the subtree-scoped
 * atlas-region-manager role grants `regions: create` (the document-manager
 * fallback grants read/update only, and atlas-event-manager grants nothing on
 * regions), so a non-admin manager reaching this create is necessarily that
 * scoped manager.
 *
 * ⚠ **In practice a parentless country create is the only write that reaches
 * here**: `requireParent` is a field hook, which Payload runs first, and it
 * refuses every other parentless write. The two are not interchangeable — this
 * one is about authority, so it owes a 403 naming the manager's own area rather
 * than a field error inviting them to pick a parent a country cannot have.
 */
export const requireOwnedParentOnCreate: CollectionBeforeValidateHook = ({
  data,
  operation,
  req,
}) => {
  if (operation !== 'create') return data
  const user = req.user
  if (isAdminManager(user)) return data
  if (isManager(user) && !data?.parent) {
    throw new APIError(
      'You can only create regions inside your own area — choose a parent region.',
      403,
    )
  }
  return data
}
