import type { LoginCollectionConfig, LoginDocument } from './types'
import type { CollectionSlug, Payload } from 'payload'

import { readAnyLoginToken } from './token'

/**
 * Whether this collection has the `_verified` column — the flag an emailed
 * link sets once it reaches its reader.
 *
 * ⚠ **Not every auth collection has the column.** Payload adds it only for one
 * configuring `auth.verify` (`getAuthFields.js`), so a collection without it
 * would read `undefined` and a write would name a field that does not exist.
 * Read off the sanitized config rather than configured, because that is
 * Payload's own answer.
 */
export function hasAcceptedFlag(payload: Payload, slug: string): boolean {
  return Boolean(payload.collections[slug as CollectionSlug]?.config.auth?.verify)
}

/**
 * Record that an emailed link reached its reader: the address is confirmed
 * (`_verified`). **Any click on any link counts** — a follow link to the map,
 * a page link opened on the sign-in page, an expired one (owner decision,
 * 2026-12-04). Nobody is asked to confirm their address any more.
 *
 * ⚠ **It runs on a `GET`, so a mail scanner fetching every link confirms the
 * address too.** Accepted: the flag says only that the address takes mail, and
 * a scanner inside the recipient's own mailbox proves that much. It grants
 * nothing — a session still needs the sign-in page's `POST` — and it is the
 * one write any `GET` here makes. `lastLoginAt` is what says a person used
 * SahajCloud, and only `createSession` stamps that.
 *
 * ⚠ `payload.db.updateOne`, not `update`: bookkeeping must not run the
 * account's hooks, or re-validate a stored row a newer validator refuses.
 * Skipped when already set or refused by `isEligible`, so a click usually
 * costs no write.
 */
export async function recordReached({
  account,
  config,
  payload,
}: {
  /** Read with `_verified` selected — every caller already holds it. */
  account: LoginDocument
  config: LoginCollectionConfig
  payload: Payload
}): Promise<void> {
  if (!hasAcceptedFlag(payload, config.slug) || account._verified === true) return
  if (config.isEligible && !config.isEligible(account)) return
  await payload.db.updateOne({
    collection: config.slug,
    id: account.id,
    data: { _verified: true },
    returning: false,
  })
}

/**
 * {@link recordReached} for a delivered token, live or expired, on a page that
 * holds the token rather than the account — the sign-in page and the logged-out
 * verify page. An expired link still counts: it is authentic, so whoever opened
 * it was mailed at that address. Never throws, like {@link recordReachedById}.
 */
export async function recordReachedByToken({
  config,
  payload,
  token,
}: {
  config: LoginCollectionConfig
  payload: Payload
  token: null | string | undefined
}): Promise<void> {
  const read = await readAnyLoginToken(token, payload.secret)
  const claims =
    read.status === 'valid' ? read.token.claims : read.status === 'expired' ? read.claims : null
  if (!claims || claims.collection !== config.slug) return
  await recordReachedById({ config, id: claims.userId, payload })
}

/**
 * {@link recordReached} for an account known only by its id — a token's claim.
 *
 * ⚠ **It never throws.** Every caller runs on a `GET`, beside its own read or
 * redirect, and a failed bookkeeping write must not cost the reader the page.
 */
export async function recordReachedById({
  config,
  id,
  payload,
}: {
  config: LoginCollectionConfig
  id: number | string
  payload: Payload
}): Promise<void> {
  try {
    const account = (await payload.findByID({
      collection: config.slug,
      id,
      depth: 0,
      // `as never`: `joins` narrows per collection — see `createSession`.
      joins: false as never,
      overrideAccess: true,
      select: { _verified: true, ...config.select },
    })) as unknown as LoginDocument
    await recordReached({ account, config, payload })
  } catch (error) {
    // A deleted account, or a failed write.
    payload.logger.warn({
      msg: 'login: could not record a delivered link as reached',
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
