import type { FieldHook } from 'payload'

import { APIError, ValidationError } from 'payload'

import { isAdminManager, isManager } from '@/plugins/access'
import { relationId } from '@/plugins/access/documentManagers'

import { levelTakesParent } from '../regionLevels'

/**
 * Refuses a region whose `parent` would leave it outside the atlas tree: a region, city or
 * venue with none at all, and a root country a scoped manager creates outside their own area.
 * Such a node falls outside every manager's area above it, so nobody but an admin can reach
 * it or its events.
 *
 * ⚠ **Two refusals in one hook, because `parent` is the value both read — but they keep
 * different replies.** The shape is a field error, offering the picker, and it binds admins.
 * The authority is a 403 naming the manager's own area, because the only level still reaching
 * it is `country`, which has no parent to offer.
 */
export const requireParent: FieldHook = ({ operation, originalDoc, req, siblingData, value }) => {
  // ⚠ **Read off `siblingData`, never `value`.** Payload runs a level's fields concurrently
  // (`fields/hooks/beforeValidate/traverseFields.js` awaits one `Promise.all`), so
  // `siblingData.level` fills from the stored row only after `level`'s own hooks.
  const level = siblingData.level ?? originalDoc?.level
  const named = relationId(value) !== null
  // An unknown level passes: a create that omits `level` takes the `country` default, which
  // needs no parent.
  if (!levelTakesParent(level)) {
    // `create` access lets a parentless write through on purpose: the admin asks it with no
    // data at all to decide whether to show the Create button, so it cannot tell an opened
    // form from a rootless submit, and only a real write runs a field hook. Beyond admins
    // only `atlas-region-manager` grants `regions: create`, so this manager is that one.
    if (!named && operation === 'create' && !isAdminManager(req.user) && isManager(req.user)) {
      throw new APIError(
        'You can only create regions inside your own area — choose a parent region.',
        403,
      )
    }
    return value
  }
  // ⚠ **`required: true` is what the shape half replaces, and a legacy row is why.** Payload
  // fills an omitted field from the stored row before `required` is checked, so `required`
  // would refuse an unrelated write to a row stored before this guard — production held one
  // (city 1728, Kazan). Only a field `beforeValidate` hook sees an omission as an omission.
  const omitted = operation === 'update' && siblingData.parent === undefined
  // ⚠ **A level change is not an unrelated write.** Promoting a country to a city leaves
  // `parent` out while making it mean something new, so the omission is honoured only while
  // the level stands still. `requireRegion` on `Events.region` reads an omission the same way.
  if (omitted && level === originalDoc?.level) return value
  if (named) return value
  // ⚠ **Binding admins is not binding every writer.** A `payload.db.*` call runs no hook,
  // which is how the spec manufactures a parentless row to test against.
  // `scripts/audit-region-parents.ts` finds one that got in that way.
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
