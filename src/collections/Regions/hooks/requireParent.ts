import type { FieldHook } from 'payload'

import { ValidationError } from 'payload'

import { relationId } from '@/plugins/access/documentManagers'

import { levelTakesParent } from '../parentLevels'

/**
 * Refuses a region, city or venue with no parent. Such a node falls outside
 * every manager's area above it, so nobody but an admin can reach it or its
 * events, and it sits outside the atlas tree altogether. Binds admins too.
 *
 * ⚠ **`required: true` is what this replaces, and a legacy row is why.**
 * Payload fills an omitted field from the stored row before `required` is
 * checked, so `required` would refuse an unrelated write to a row stored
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
export const requireParent: FieldHook = ({ operation, originalDoc, siblingData, value }) => {
  const level = siblingData.level ?? originalDoc?.level
  if (!levelTakesParent(level)) return value
  const omitted = operation === 'update' && siblingData.parent === undefined
  if (omitted && level === originalDoc?.level) return value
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
