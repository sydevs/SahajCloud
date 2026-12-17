import type { FieldHook } from 'payload'

import { ValidationError } from 'payload'

import { relationId } from '@/plugins/access/documentManagers'

/**
 * Refuses an event with no region, on a draft too: Payload skips `required` on a draft
 * save, and a region manager's write access to an event is its `region` — so a regionless
 * first draft locked out the manager who created it. Binds admins and the class import as
 * well. An update that leaves `region` out still passes, so a job writing an unrelated
 * column to an older regionless row is not refused.
 */
export const requireRegion: FieldHook = ({ operation, siblingData, value }) => {
  // A field hook, as `refuseContactWithoutBox` is, because only a field `beforeValidate`
  // sees an omitted value as omitted. ⚠ Read the omission off `siblingData`, never
  // `value`, which already carries the stored row's. `relationId` is the access layer's,
  // which reads a numeric string as the id Payload stores it as.
  const omittedOnUpdate = operation === 'update' && siblingData.region === undefined
  // ⚠ **Testing for `null` is safe here and nowhere earlier.** `relationId('')` is `0`,
  // so this is the shape `regionSubtreeAccess.ts` forbids; it holds only because Payload
  // coerces `''`, `'none'`, `'null'` and `null` to `null` in the field pass ahead of field
  // hooks. Access runs before that pass, and tests for "not an owned id" instead.
  if (omittedOnUpdate || relationId(value) !== null) return value
  throw new ValidationError({
    collection: 'events',
    errors: [
      {
        path: 'region',
        message: 'Choose the city or venue this event belongs to. A draft needs one too.',
      },
    ],
  })
}
