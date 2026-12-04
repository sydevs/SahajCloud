import type { LoginCollectionConfig, LoginDocument, LoginMailArgs } from './types'
import type { CollectionSlug, Payload } from 'payload'

import { z } from 'zod'

import { signInLinkUrl } from './links'
import { emailFrom, generateEmail, generateEmailSubject } from './mail'
import { recordReached } from './reached'
import { createSession } from './session'
import {
  type ExpiredLinkClaims,
  isAdminPath,
  readAnyLoginToken,
  SIGNIN_TOKEN_TTL_MS,
} from './token'

/**
 * Issuing a sign-in link: the work, with no wiring around it. Two callers —
 * `POST /api/<slug>/request-magic-link` and the sign-in page's Server Action —
 * so everything that bounds abuse lives here rather than in either: the
 * throttle, the eligibility refusal, and the discipline of reporting nothing. A
 * second implementation would drift, and the one that drifts is the only in-app
 * bound on per-account link volume.
 */

/**
 * How long an account must wait between sign-in link requests.
 *
 * ⚠ **This is the only in-app bound on per-account link volume.** Rate limiting
 * is enforced at the Cloudflare edge (`docs/rules/api-clients.md`), and the edge
 * keys on IP, which cannot see the email in the request body.
 */
export const REQUEST_LINK_THROTTLE_MS = 60 * 1000

/**
 * How long a delivered link lasts, as the recipient is told.
 *
 * Derived, and shared by the mail and the page that asks for it, so changing
 * the TTL cannot leave either one saying otherwise.
 */
export const SIGNIN_VALID_FOR = `${SIGNIN_TOKEN_TTL_MS / 60_000} minutes`

/**
 * The one spelling of a submitted request: the address, and the page to return to.
 *
 * ⚠ Both callers parse with this. Normalisation living in one of them would let
 * the other miss a match, and the uniform answer below would hide the miss.
 */
export const magicLinkEmailSchema = z.object({
  // Normalised to match what is stored: Payload's own `email` base field
  // lowercases and trims on every write, so a bare equality against the typed
  // address misses `John.Smith@…`.
  email: z.string().trim().email().toLowerCase(),
  // The page that sent the holder here, carried into the link (`returnPath`).
  // ⚠ `.catch`: a malformed value is dropped, never refused — refusing it
  // would be a second answer beside the uniform one.
  redirect: z.string().optional().catch(undefined),
})

/**
 * The admin page a sign-in link may return its holder to, or `undefined` for
 * the dashboard.
 *
 * The value is anonymous input, so it must be an {@link isAdminPath} — an
 * origin is never taken from it. The sign-in and logout routes are dropped too:
 * returning to either would bounce the holder straight back out of the session
 * the link just bought.
 */
export function returnPath(payload: Payload, redirect: null | string | undefined) {
  if (!isAdminPath(redirect)) return undefined
  const { admin, routes } = payload.config
  const leaves = [admin.routes.login, admin.routes.logout].map((route) => `${routes.admin}${route}`)
  return leaves.some((route) => redirect.startsWith(route)) ? undefined : redirect
}

/**
 * Mint, stamp and send, or do nothing. Never reports which.
 *
 * Every eligible account gets a sign-in link, whether or not any email has
 * reached it before: following the link is what confirms the address
 * (`redeem`), so there is no separate confirmation step to send instead.
 *
 * ⚠ **It tells no caller what happened**, and that silence is the point: a
 * caller that could distinguish "sent" from "unknown address", "ineligible" or
 * "throttled" would be an account-enumeration oracle, and both callers are
 * anonymous by necessity. It throws only on a transport failure, which every
 * caller swallows for the same reason.
 *
 * ⚠ **One exception, and it is not an oracle anywhere it can be reached.** With
 * `config.previewAutoSignIn` set, any account of the collection is signed in
 * here and the token returned, so a reviewer can be any manager in a preview
 * and the loop needs no credential of its own. The option is off in production,
 * in CI and in local dev, so there the answer is uniform for every address —
 * see {@link LoginCollectionConfig.previewAutoSignIn}.
 */
export async function issueMagicLink({
  config,
  email,
  payload,
  redirect,
}: {
  config: LoginCollectionConfig
  email: string
  payload: Payload
  /** The page to return to once signed in. Dropped unless {@link returnPath} keeps it. */
  redirect?: string
}): Promise<undefined | { token: string }> {
  const { slug } = config

  // Bounded: this is the one unauthenticated read in the feature, and the
  // fields below are everything it consumes. `config.select` is what lets
  // `isEligible` read a field of its own without widening this for everyone.
  const { docs } = await payload.find({
    collection: slug,
    where: { email: { equals: email } },
    limit: 1,
    depth: 0,
    // `as never`: `joins` narrows per collection, so over the whole slug union
    // it collapses to `undefined`. Same cast, same reason, as `createSession`.
    joins: false as never,
    overrideAccess: true,
    select: { _verified: true, email: true, magicLinkIssuedAt: true, name: true, ...config.select },
  })

  const account = docs[0] as LoginDocument | undefined
  // No address is nothing to send to. Unreachable through the query above, which
  // matched on `email` — but the field is nullable on a structural document, and
  // a silent `sendEmail(undefined)` is the wrong way to find that out.
  if (!account?.email) return

  // Read off the fetched document, not `req.user` — every caller is anonymous,
  // so there is none.
  if (config.isEligible && !config.isEligible(account)) return

  // Before the throttle on purpose: the smoke lane signs in many times in a
  // run, and a minute's wait between them would fail it rather than bound
  // anything — nothing is mailed and no link is minted on this path.
  if (config.previewAutoSignIn) {
    // The JWT strategy yields no user while `_verified` is false, and asking
    // here is the same proof of the address a delivered link's click is.
    await recordReached({ account, config, payload })
    return { token: await createSession(payload, slug, account.id) }
  }

  const now = new Date()
  const outstanding = account.magicLinkIssuedAt
  if (outstanding && now.getTime() - new Date(outstanding).getTime() < REQUEST_LINK_THROTTLE_MS) {
    return
  }

  // Stamped before the send: the token's claim must match what is stored, and a
  // stamp written afterwards would leave a window where a delivered link
  // matches nothing. A failed send therefore costs the account one throttle
  // window, which is the safer way round.
  await stampIssuedAt(payload, slug, account.id, now)

  const args: LoginMailArgs = {
    doc: account,
    project: config.project?.(account) ?? undefined,
    signInUrl: await signInLinkUrl(
      config,
      account.id,
      payload.secret,
      now,
      returnPath(payload, redirect),
    ),
    validFor: SIGNIN_VALID_FOR,
  }

  // Inline, not queued: the throttle above bounds the volume this can
  // generate, and a queued send would let the caller's request return before
  // delivery could fail.
  await payload.sendEmail({
    to: account.email,
    from: emailFrom(args.project),
    subject: generateEmailSubject(args),
    ...(await generateEmail(args)),
  })
}

/**
 * Mail a fresh sign-in link for an expired one — the "Send me a fresh link"
 * button, so someone opening an email weeks late is one click from getting in
 * rather than asked to type their address.
 *
 * The expired token's claims are authentic (`SignedTokenResult`), so they name
 * the account, and the fresh link goes to that account's **stored** address
 * through {@link issueMagicLink} — its throttle, its eligibility check and its
 * silence included. It returns to the page the old link opened.
 *
 * ⚠ **It answers nothing either way**, like `issueMagicLink`. A token that is
 * not an expired link of this collection sends nothing, and the caller shows
 * the same "check your email" whatever happened.
 */
export async function renewExpiredLink({
  config,
  payload,
  token,
}: {
  config: LoginCollectionConfig
  payload: Payload
  token: null | string | undefined
}): Promise<void> {
  const read = await readAnyLoginToken(token, payload.secret)
  const claims: ExpiredLinkClaims | undefined = read.status === 'expired' ? read.claims : undefined
  if (!claims || claims.collection !== config.slug) return

  const account = await payload
    .findByID({
      collection: config.slug,
      id: claims.userId,
      depth: 0,
      joins: false as never,
      overrideAccess: true,
      select: { email: true },
    })
    .catch(() => null)
  const email = (account as LoginDocument | null)?.email
  if (!email) return

  await issueMagicLink({ config, email, payload, redirect: claims.to })
}

/**
 * A sign-in link for one account, minted exactly as a delivered one is, with no
 * mail — the operator's break-glass (`scripts/signin-link.ts`).
 *
 * ⚠ **It stamps `magicLinkIssuedAt`, and must.** the redeem route spends a
 * link only while its `issuedAt` equals the stored stamp, so a token signed
 * without one is refused as invalid on the only click that matters. Stamping
 * replaces any outstanding link and restarts the throttle window, exactly as a
 * fresh request does.
 *
 * No eligibility or acceptance check: {@link issueMagicLink} answers anonymous
 * callers and must not say why it sent nothing, while the script's caller is an
 * operator who needs to be told — so the script checks, and says.
 */
export async function mintSignInLink({
  config,
  id,
  now = new Date(),
  payload,
}: {
  config: LoginCollectionConfig
  id: number | string
  now?: Date
  payload: Payload
}): Promise<string> {
  await stampIssuedAt(payload, config.slug, id, now)
  return signInLinkUrl(config, id, payload.secret, now)
}

/**
 * Record the instant a link is minted. The stamp is the link's nonce, its
 * throttle window, and what a fresh request overwrites — see `magicLinkIssuedAt`.
 */
async function stampIssuedAt(
  payload: Payload,
  slug: CollectionSlug,
  id: number | string,
  now: Date,
) {
  await payload.update({
    collection: slug,
    id,
    data: { magicLinkIssuedAt: now.toISOString() } as never,
    depth: 0,
    overrideAccess: true,
  })
}
