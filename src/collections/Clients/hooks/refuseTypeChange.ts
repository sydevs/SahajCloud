import type { FieldHook } from 'payload'

import { ValidationError } from 'payload'

/**
 * A website's record never becomes an app's, nor the reverse: its API key would then be live in
 * one while the rules of the other decide where it works and what it may claim.
 *
 * ⚠ A hook beside `access.update: () => false`, which is skipped under `overrideAccess` and
 * otherwise drops the value in silence. Field hooks run first, so the refusal is said either way.
 */
export const refuseTypeChange: FieldHook = ({ operation, previousValue, value }) => {
  if (operation !== 'update' || value == null || !previousValue || value === previousValue) {
    return value
  }
  throw new ValidationError({
    collection: 'clients',
    errors: [
      {
        path: 'type',
        message:
          'This can’t be changed once saved. Add a new website or app, which gets an API key of its own.',
      },
    ],
  })
}
