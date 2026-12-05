/**
 * Login plugin — passwordless sign-in for any auth collection it is pointed at.
 *
 * - `loginPlugin.ts` — the wiring: fields, hooks, the admin login view, and
 *   the invitation job. `src/collections/Managers/login.ts` is the one entry.
 * - `endpoints/` — the request route, the one route that spends any link, and
 *   the follow route that records a public link's click on its way out.
 * - `magicLinks.ts` — issuing a sign-in link, shared by the request route and
 *   the sign-in page.
 * - `preflight.ts` — the checks a delivered link passes, and the per-kind rules
 *   behind them, shared by the redeem route and the sign-in page.
 * - `token.ts` / `links.ts` — the link kinds as separate JWT audiences, and the
 *   URLs each is mailed as.
 * - `reached.ts` — confirming an address from a click on any emailed link.
 * - `session.ts` — minting a session without a password, and its cookie.
 * - `invitations.ts`, `invite.ts`, `grantSummary.ts` — the responsibility queue,
 *   the email it sends, and what that email names (#839).
 * - `impersonation/` — the support account acting as a manager, wired onto the
 *   same `managers` entry. See its `AGENTS.md`.
 *
 * ⚠ The routes are not exported, only their paths. `loginPlugin` is their one
 * caller, and exporting them would invite a collection to wire its own copy.
 */

export { FOLLOW_PATH } from './endpoints/follow'
export { REDEEM_PATH } from './endpoints/redeem'
export { EXPIRED_REASON, preflight } from './preflight'
export { composeResponsibilityEmails } from './invite'
export { INVITATION_DELAY_MS } from './invitations'
export { setImpersonatedProject } from './impersonation/endpoints'
export { followLinkUrl, pageLinkUrl } from './links'
export { emailFrom } from './mail'
export { hasAcceptedFlag, recordReached, recordReachedByToken } from './reached'
export { lastLoginAt, loginPlugin, magicLinkIssuedAt } from './loginPlugin'
export {
  issueMagicLink,
  magicLinkEmailSchema,
  mintSignInLink,
  renewExpiredLink,
  REQUEST_LINK_THROTTLE_MS,
  returnPath,
  SIGNIN_VALID_FOR,
} from './magicLinks'
export { createSession, sessionCookie, sessionCookieParts, signSessionToken } from './session'
export { responsibilityLabel, summarizeGrants } from './grantSummary'
export type { GrantSummary } from './grantSummary'
export {
  INVITE_TOKEN_TTL_MS,
  isAdminPath,
  LINK_TOKEN_TTL_MS,
  LINK_VALID_FOR,
  readAnyLoginToken,
  readInviteToken,
  readLinkToken,
  readSigninToken,
  signInviteToken,
  signLinkToken,
  signSigninToken,
  SIGNIN_TOKEN_TTL_MS,
} from './token'
export type { Preflight } from './preflight'
export type { LoginToken } from './token'
export type { LoginCollectionConfig, LoginDocument, LoginMailArgs } from './types'
