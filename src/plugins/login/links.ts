import type { LoginCollectionConfig } from './types'

import { getServerUrl } from '@/lib/utilities/serverUrl'

import { FOLLOW_PATH } from './endpoints/follow'
import { signFollowToken, signLinkToken, signSigninToken } from './token'

/**
 * The URLs the emailed links carry, one per token kind.
 *
 * ⚠ **A sign-in or page link addresses the sign-in page, never the redeem
 * route.** The page reads the token and records only that the email arrived
 * (`recordReached`), so a mail scanner's `GET` spends nothing and signs nobody
 * in; the session is minted only behind that page's form. Both use `?token=`:
 * the page tells the kinds apart by the token's own audience
 * (`readAnyLoginToken`). A follow link goes through its own route instead.
 */
function pageUrl(config: LoginCollectionConfig, token: string) {
  return `${getServerUrl()}${config.requestPagePath}?token=${encodeURIComponent(token)}`
}

/** Who a link signs in, and the instant it was minted. */
const claimsFor = (config: LoginCollectionConfig, userId: number | string, now: Date) => ({
  collection: config.slug as string,
  issuedAt: now.getTime(),
  userId,
})

/**
 * A sign-in link. ⚠ `now` must be the instant stamped into
 * `magicLinkIssuedAt`, or the redeem route refuses it — see `stampIssuedAt`.
 *
 * @param to - The admin page to return to once signed in. @see returnPath
 */
export async function signInLinkUrl(
  config: LoginCollectionConfig,
  userId: number | string,
  secret: string,
  now: Date,
  to?: string,
): Promise<string> {
  const claims = { ...claimsFor(config, userId, now), ...(to && { to }) }
  return pageUrl(config, await signSigninToken(claims, secret, now))
}

/**
 * A link that signs its holder in and lands on one admin page.
 *
 * @param to - The admin path to land on. Refused unless under `/admin/`.
 * @param label - What the link opens, for the confirmation page.
 * @param tab - A tab to open that page on, by label. @see seedTabPreference
 * @param ttlMs - How long it works, when not `LINK_TOKEN_TTL_MS`.
 */
export async function pageLinkUrl(
  config: LoginCollectionConfig,
  userId: number | string,
  { label, tab, to, ttlMs }: { label: string; tab?: string; to: string; ttlMs?: number },
  secret: string,
  now: Date = new Date(),
): Promise<string> {
  const token = await signLinkToken(
    { ...claimsFor(config, userId, now), label, to, ...(tab && { tab }) },
    secret,
    now,
    ttlMs,
  )
  return pageUrl(config, token)
}

/**
 * A link to a public page that passes through `GET /api/<slug>/follow` once,
 * recording that the email reached its reader, then forwards there. It signs
 * nobody in and never expires. @see endpoints/follow.ts
 *
 * @param url - The public page, absolute. Refused at reading unless `http(s)`.
 */
export async function followLinkUrl(
  config: LoginCollectionConfig,
  userId: number | string,
  url: string,
  secret: string,
  now: Date = new Date(),
): Promise<string> {
  const token = await signFollowToken({ ...claimsFor(config, userId, now), url }, secret, now)
  return `${getServerUrl()}/api/${config.slug}${FOLLOW_PATH}?link=${encodeURIComponent(token)}`
}
