import type { CollectionAfterChangeHook } from 'payload'

/**
 * A new address has not bounced: clear `emailBouncedAt` when `email` changes,
 * so the contacts table stops warning about an address nobody uses any more.
 *
 * ⚠ `afterChange` with `payload.db.updateOne`, not `beforeChange`: the field's
 * `update: () => false` lock strips any value a hook adds to `data`, which is
 * what keeps the bounce webhook its only other writer.
 */
export const clearEmailBounce: CollectionAfterChangeHook = async ({ doc, previousDoc, req }) => {
  if (!doc.emailBouncedAt || !previousDoc || previousDoc.email === doc.email) return doc
  await req.payload.db.updateOne({
    collection: 'managers',
    id: doc.id,
    data: { emailBouncedAt: null },
    req,
    returning: false,
  })
  return { ...doc, emailBouncedAt: null }
}
