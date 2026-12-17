import type {
  CollectionAfterReadHook,
  Field,
  FieldAccess,
  FlattenedField,
  SanitizedCollectionConfig,
} from 'payload'

import { isOwnRow } from './adminOnly'

type LockedField = { name: string; read: FieldAccess }

/**
 * This field's `read` lock, or `undefined` for a field without one — shared
 * with the sweeps in `managers-access.int.spec.ts` and
 * `legacy-data-access.int.spec.ts`, so they cannot disagree with this hook
 * about what counts as locked.
 */
export function readLockOf(field: FlattenedField | Field): FieldAccess | undefined {
  const read = (field as { access?: { read?: unknown } }).access?.read
  return typeof read === 'function' ? (read as FieldAccess) : undefined
}

function lockedReadFields(fields: FlattenedField[]): LockedField[] {
  const locked: LockedField[] = []
  for (const field of fields) {
    if (!('name' in field)) continue
    const read = readLockOf(field)
    if (read) locked.push({ name: field.name, read })
  }
  return locked
}

// Keyed on the sanitized field array rather than the slug, so a spec passing a
// throwaway config gets its own entry.
const lockedCache = new WeakMap<FlattenedField[], LockedField[]>()

function lockedFields(collection: SanitizedCollectionConfig): LockedField[] {
  const cached = lockedCache.get(collection.flattenedFields)
  if (cached) return cached
  const locked = lockedReadFields(collection.flattenedFields)
  lockedCache.set(collection.flattenedFields, locked)
  return locked
}

/**
 * Re-apply every field `read` lock when a caller reads its own auth collection.
 *
 * ⚠ **A field lock only covers a read that checks access, and a self-read may not.**
 * `refreshOperation` re-reads with `findByID` and no `overrideAccess: false`, so
 * every lock is skipped and `POST /api/clients/refresh-token` returned the caller's
 * own decrypted `apiKey` and `mailingList` provider secret to a key that ships in the
 * browser (#822); `disableLocalStrategy` does not close it. A hook runs on every read
 * path, so this holds whichever operation forgets the flag next — the hole is
 * Payload's auth operations, not anything about `clients`.
 */
export const stripLockedFieldsOnSelfRead: CollectionAfterReadHook = async ({
  collection,
  doc,
  req,
}) => {
  // Authentication is unaffected: `APIKeyAuthentication` resolves before `req.user`
  // exists, and matches the `apiKeyIndex` hash rather than the field.
  if (req.user?.collection !== collection.slug) return doc
  const id = (doc as { id?: number | string })?.id
  // ⚠ Only the caller's OWN row — on any row this also stripped internal
  // `overrideAccess: true` reads, and a stripped `notificationPreferences` moved an
  // event's `nextCheckAt` from 30 days to 90 (#908). ⚠ It is only a proxy, though:
  // `afterRead` sees no `overrideAccess`, so an internal own-row read is stripped too.
  if (!isOwnRow(req.user.id, id)) return doc

  for (const field of lockedFields(collection)) {
    // Evaluated, not assumed, so this denies exactly what field access would have.
    const allowed = await field.read({
      req,
      id,
      data: doc,
      siblingData: doc,
      doc,
    })
    if (!allowed) delete (doc as Record<string, unknown>)[field.name]
  }
  return doc
}
