/**
 * Login plugin — passwordless sign-in for any auth collection it is pointed at.
 *
 * `loginPlugin.ts` is the wiring, and `src/collections/Managers/login.ts` the one entry.
 * `endpoints/` holds the request route, the one that spends any link, and the follow one.
 * `invitations.ts`, `invite.ts` and `grantSummary.ts` are the responsibility queue, its
 * email and what that email names (#839). `impersonation/` is the support account acting
 * as a manager, wired onto the same `managers` entry — see its `AGENTS.md`.
 *
 * ⚠ The routes are not exported, only their paths. `loginPlugin` is their one
 * caller, and exporting them would invite a collection to wire its own copy.
 */

export { REDEEM_PATH } from './endpoints/redeem'
export { EXPIRED_REASON, preflight } from './preflight'
export { composeResponsibilityEmails } from './invite'
export { INVITATION_DELAY_MS } from './invitations'
export { setImpersonatedProject } from './impersonation/endpoints'
export { followLinkUrl, pageLinkUrl } from './links'
export { emailFrom } from './mail'
export { recordReached, recordReachedByToken } from './reached'
export { loginPlugin } from './loginPlugin'
export {
  issueMagicLink,
  magicLinkEmailSchema,
  mintSignInLink,
  renewExpiredLink,
  REQUEST_LINK_THROTTLE_MS,
  returnPath,
  SIGNIN_VALID_FOR,
} from './magicLinks'
export { createSession, sessionCookie, sessionCookieParts } from './session'
export { responsibilityLabel, summarizeGrants } from './grantSummary'
export type { GrantSummary } from './grantSummary'
export {
  INVITE_TOKEN_TTL_MS,
  LINK_TOKEN_TTL_MS,
  readAnyLoginToken,
  readInviteToken,
  readLinkToken,
  readSigninToken,
  signInviteToken,
  signLinkToken,
  signSigninToken,
  SIGNIN_TOKEN_TTL_MS,
} from './token'

export type { LoginCollectionConfig } from './types'
