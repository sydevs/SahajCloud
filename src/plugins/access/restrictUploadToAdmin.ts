import type { CollectionBeforeChangeHook } from 'payload'

import { APIError } from 'payload'

import { isAdminManager } from './adminOnly'

type RestrictUploadToAdminOptions = {
  /** Resource name used in the error message, e.g. 'audio file on a meditation'. */
  label: string
}

/**
 * Factory for a `beforeChange` hook that locks an upload collection's file binary on
 * existing documents. The file is not a field — a replacement arrives as `req.file`
 * and a removal as a strict `data.filename === null`, distinct from a partial update
 * that merely omits it — so per-field `access.update` guards neither. Replacing is
 * admins only; a system or seed call (`req.user == null`) and an API client pass
 * through, driving no upload UI and holding no write here. A removal is refused.
 *
 * Do **not** set `hideRemoveFile`: Payload's Upload only replaces a file by first
 * removing it, so hiding the button would block replacement entirely.
 */
export const restrictUploadToAdmin =
  ({ label }: RestrictUploadToAdminOptions): CollectionBeforeChangeHook =>
  ({ data, operation, originalDoc, req }) => {
    if (operation !== 'update') return data
    if (!originalDoc?.filename) return data // no existing file to protect

    // Clearing the file leaves an invalid fileless upload document — never
    // allowed, for any user. Delete the document instead.
    if (!req.file && data?.filename === null) {
      throw new APIError(`The ${label} cannot be removed; delete the document instead.`, 403)
    }

    // Replacing the existing file is restricted to admin managers.
    if (req.file && req.user?.collection === 'managers' && !isAdminManager(req.user)) {
      throw new APIError(`Only admins can replace the ${label}.`, 403)
    }

    return data
  }
