import type { PayloadRequest } from 'payload'

import { commitTransaction, initTransaction, killTransaction } from 'payload'

/**
 * Run `work` inside `req`'s transaction, settling only one this call opened.
 *
 * A caller already in a transaction — a visitor's registration, an endpoint's own — keeps it:
 * its outcome is the caller's to decide, and Payload kills an inherited transaction itself
 * when the enclosing operation throws.
 *
 * ⚠ Not `src/plugins/eventImport/transaction.ts`'s `inTransaction`, which works on a copy of
 * `req` and therefore always owns what it opens.
 */
export async function inOwnedTransaction<T>(
  req: PayloadRequest,
  work: () => Promise<T>,
): Promise<T> {
  const owned = await initTransaction(req)
  try {
    const result = await work()
    if (owned) await commitTransaction(req)
    return result
  } catch (error) {
    if (owned) await killTransaction(req)
    throw error
  }
}
