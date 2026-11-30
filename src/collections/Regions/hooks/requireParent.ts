import type { FieldHook } from 'payload'

import { APIError, ValidationError } from 'payload'

import { isAdminManager, isManager } from '@/plugins/access'
import { relationId } from '@/plugins/access/documentManagers'

import { levelTakesParent } from '../regionLevels'

/**
 * Refuses a region whose `parent` would leave it outside the atlas tree: a
 * region, city or venue with none at all, and a root country a scoped manager
 * creates outside their own area. Such a node falls outside every manager's
 * area above it, so nobody but an admin can reach it or its events.
 *
 * ⚠ **Two refusals in one hook, because `parent` is the value both read — but
 * they keep different replies.** The shape is a field error, offering the
 * picker, and it binds admins. The authority is a 403 naming the manager's own
 * area, because the only level still reaching it is `country`, which has no
 * parent to offer. `create` access lets a parentless write through on purpose:
 * the admin asks it with no data at all to decide whether to show the Create
 * button, so it cannot tell an opened form from a rootless submit. Only a real
 * write runs a field hook. Beyond admins, only `atlas-region-manager` grants
 * `regions: create` — the document-manager fallback grants read and update
 * only — so a non-admin manager here is necessarily that scoped manager.
 *
 * ⚠ **`required: true` is what the shape half replaces, and a legacy row is
 * why.** Payload fills an omitted field from the stored row before `required`
 * is checked, so `required` would refuse an unrelated write to a row stored
 * before this guard — and production held one (city 1728, Kazan). Only a field
 * `beforeValidate` hook sees an omitted value as omitted, so only it can judge
 * every write that names `parent` while letting the rest through.
 * `requireRegion` on `Events.region` reads an omission the same way, and its
 * docblock owns both ⚠ behind that: read it off `siblingData`, never `value`,
 * and why a `null` test is safe here and nowhere earlier.
 *
 * ⚠ **A level change is not an unrelated write.** Promoting a country to a
 * city leaves `parent` out while making it mean something new, so the omission
 * is honoured only while the level stands still.
 *
 * ⚠ **The level is read from `siblingData` with the stored row as the
 * fallback, and an unknown level passes.** Payload runs a level's fields
 * concurrently (`fields/hooks/beforeValidate/traverseFields.js` awaits one
 * `Promise.all`), so `siblingData.level` is filled from the stored row only
 * after `level`'s own hooks — which may be after these. A level that was *sent*
 * is in `siblingData` from the start, `originalDoc` answers an update that
 * omitted it, and a create that omits it takes the `country` default, which
 * needs no parent.
 *
 * ⚠ **Binding admins is not binding every writer.** A `payload.db.*` call runs
 * no hook, which is how the spec manufactures a parentless row to test
 * against. `scripts/audit-region-parents.ts` finds one that got in that way.
 */
export const requireParent: FieldHook = ({ operation, originalDoc, req, siblingData, value }) => {
  const level = siblingData.level ?? originalDoc?.level
  const named = relationId(value) !== null
  if (!levelTakesParent(level)) {
    if (!named && operation === 'create' && !isAdminManager(req.user) && isManager(req.user)) {
      throw new APIError(
        'You can only create regions inside your own area — choose a parent region.',
        403,
      )
    }
    return value
  }
  const omitted = operation === 'update' && siblingData.parent === undefined
  if (omitted && level === originalDoc?.level) return value
  if (named) return value
  throw new ValidationError({
    collection: 'regions',
    errors: [
      {
        path: 'parent',
        message: 'Choose the region this one sits inside. Only a country has no parent.',
      },
    ],
  })
}
