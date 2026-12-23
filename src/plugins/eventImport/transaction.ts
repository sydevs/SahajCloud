import type { Skip } from './run'
import type { PayloadRequest } from 'payload'

import { commitTransaction, initTransaction, killTransaction } from 'payload'

/**
 * ⚠ **One transaction per row or centre**, so one a later step refuses leaves no
 * empty city and no unused manager account behind. They commit in order, so a
 * later one is filed under a city an earlier one created, and the duplicate check
 * catches a twin inside the batch as well as one already listed.
 */
export async function inTransaction<T extends object>(
  req: PayloadRequest,
  work: (rowReq: PayloadRequest) => Promise<Skip | T>,
): Promise<Skip | T> {
  // A copy, so the transaction, the locale the row's writes set and the
  // per-request memos stay the row's.
  const rowReq = { ...req, context: {}, transactionID: undefined } as PayloadRequest
  await initTransaction(rowReq)
  try {
    const outcome = await work(rowReq)
    if ('reasons' in outcome) await killTransaction(rowReq)
    else await commitTransaction(rowReq)
    return outcome
  } catch (error) {
    await killTransaction(rowReq)
    // ⚠ Only a miss or a refusal is about a row. Anything else fails the whole
    // import, keeping what earlier rows created so it can still be published or
    // cleaned up.
    throw error
  }
}
