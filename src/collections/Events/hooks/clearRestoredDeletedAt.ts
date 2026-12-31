import type { CollectionBeforeChangeHook } from 'payload'

import { eventWriteArgsOf } from './eventWrite'

/**
 * Drop a restored version's `deletedAt`, so the stamps below compute from the row Payload
 * will store. Payload clears that column itself, but only once the whole `beforeChange`
 * chain has run (payload 3.97.0).
 *
 * ⚠ Keyed on this repo's own slot, not Payload's `req.context.isRestoringVersion`, which
 * is untyped and never cleared — so a later write on the same request would clear the column
 * as if it too were a restore.
 *
 * ⚠ `_status` is the sibling rewrite and is NOT normalised here: a draft restore writes no
 * row, only a version, so the live row keeps its status.
 */
export const clearRestoredDeletedAt: CollectionBeforeChangeHook = ({ context, data }) => {
  if (eventWriteArgsOf(context)?.operation !== 'restoreVersion') return data
  return { ...data, deletedAt: null }
}
