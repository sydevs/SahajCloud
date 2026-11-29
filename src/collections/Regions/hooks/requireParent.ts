import type { FieldHook } from 'payload'

import { ValidationError } from 'payload'

import { relationId } from '@/plugins/access/documentManagers'

import { levelTakesParent } from '../parentLevels'

/**
 * Refuses a region, city or venue with no parent. Such a node falls outside
 * every manager's area above it, so nobody but an admin can reach it or its
 * events, and it sits outside the atlas tree altogether. Binds admins too: a
 * parentless node is unreachable however it was created.
 *
 * An update that leaves `parent` out still passes, so a write to an unrelated
 * column on a legacy parentless row is not refused.
 *
 * A field hook, as `requireRegion` on `Events.region` is, because only a field
 * `beforeValidate` sees an omitted value as omitted. ⚠ Read the omission off
 * `siblingData`, never `value`, which already carries the stored row's.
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
 * ⚠ **Testing for `null` is safe here and nowhere earlier**, for the reason
 * `requireRegion` states: Payload coerces `''`, `'none'`, `'null'` and `null`
 * to `null` in the field pass ahead of field hooks, while access control runs
 * before that pass and must test for "not an owned id" instead.
 */
export const requireParent: FieldHook = ({ operation, originalDoc, siblingData, value }) => {
  if (operation === 'update' && siblingData.parent === undefined) return value
  if (!levelTakesParent(siblingData.level ?? originalDoc?.level)) return value
  if (relationId(value) !== null) return value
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
