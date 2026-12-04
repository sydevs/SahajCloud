import { decodeJwt } from 'jose'

import { signToken, verifyToken, type SignedTokenResult } from '@/lib/utilities/signedToken'

/**
 * The link types a manager can be sent, as signed tokens.
 *
 * The crypto lives in `@/lib/utilities/signedToken` (a `jose` JWT); this module
 * is the kinds, their TTLs, and the claim shapes.
 *
 * ⚠ **The kinds are separate audiences, and that separation is the security
 * property.** `verifyToken` checks the audience natively, before any claim is
 * read, so a 30-day page link cannot be replayed as a sign-in and a follow
 * link cannot sign anyone in at all. None may collide with
 * `submission-feedback` or `submission-unsubscribe`, or the link types stop
 * being distinguishable — `tests/unit/login-token.spec.ts` pins the whole set.
 *
 * ⚠ **These tokens are signed with `payload.secret`, the same key that signs
 * Payload's own session JWTs**, and `JWTAuthentication` pins neither an
 * algorithm nor an audience — it accepts any HS256 token under that secret.
 * A link token is refused as a session cookie only because it names the
 * subject `userId` rather than `id`, and carries no `sid` for the session
 * check `managers` inherits. Both are accidents of Payload's verifier, not
 * guarantees this module makes, so neither claim may be renamed to `id` and
 * no `sid` may be added here. `manager-magic-link.int.spec.ts` asserts the
 * refusal rather than trusting it.
 */

/** An emailed sign-in link. Short-lived: the holder asked for it seconds ago. */
const SIGNIN_TOKEN_KIND = 'manager-signin'

/**
 * The retired invitation link. Nothing mints one; an invitation now carries
 * page links like every other email. It is still read, as a page link to the
 * dashboard, so an invitation already in an inbox keeps working until it
 * expires.
 *
 * shortcut: read-only for invitations mailed before the responsibility-email
 * rewrite; delete the kind, its reader and `INVITE_TOKEN_TTL_MS` once 7 days
 * have passed since that deploy.
 */
const INVITE_TOKEN_KIND = 'manager-invite'

/** An emailed link that signs its holder in on the way to one admin page. */
const LINK_TOKEN_KIND = 'manager-link'

/**
 * An emailed link to a public page — a class on the map, a website — that
 * passes through this server once to record that the email reached someone.
 * It signs nobody in. @see follow endpoint
 */
const FOLLOW_TOKEN_KIND = 'manager-follow'

export const SIGNIN_TOKEN_TTL_MS = 15 * 60 * 1000 // 15 minutes

export const INVITE_TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000 // 7 days

/**
 * 30 days, and reusable. Long enough for someone who reads their email weeks
 * late — the people these emails are for may open SahajCloud once in years —
 * and past the 10-day spacing of the verification reminders, so a reminder's
 * link outlives the next one. An expired link offers a fresh one in one click
 * (`renewExpiredLink`).
 *
 * ⚠ The cost is that a forwarded email signs its reader in for that long. The
 * owner accepted it (2026-12-04) over making late readers type their address.
 */
export const LINK_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000

/** How long a page link lasts, as an email can tell its reader. Derived from the TTL. */
export const LINK_VALID_FOR = `${LINK_TOKEN_TTL_MS / 86_400_000} days`

export interface LoginTokenClaims {
  /** The auth collection `userId` addresses. */
  collection: string
  /**
   * `magicLinkIssuedAt` as **epoch milliseconds**.
   *
   * ⚠ Numeric on purpose. Payload stores dates as `timestamp(3) with time
   * zone`, which holds exactly the millisecond `Date.now()` produces, so the
   * consume route can compare two numbers. Carrying an ISO rendering instead
   * would make single-use turn on string formatting.
   */
  issuedAt: number
  userId: number | string
  /**
   * The admin page a sign-in link returns its holder to — the page that sent
   * them to sign in. Only a sign-in link carries one, and only an
   * {@link isAdminPath}: it reaches the token from an anonymous form field.
   */
  to?: string
}

export type LoginTokenResult = SignedTokenResult<LoginTokenClaims>

export interface LinkTokenClaims extends LoginTokenClaims {
  /**
   * The admin path the link lands on, e.g. `/admin/collections/events/12`.
   *
   * ⚠ **A path, never a URL**, and refused unless it is under `/admin/`. It is
   * signed, so nothing but this server can choose it — the check is so that a
   * signing bug cannot become an open redirect.
   */
  to: string
  /** What the link opens, as the confirmation page names it. */
  label: string
  /**
   * An event the holder may verify without signing in, from the logged-out
   * verify page. Only a verification reminder's link to the event's own
   * manager carries one.
   */
  verifies?: number
  /**
   * A tab to open the landing page on, by its label — the account page's
   * "Contact" tab, where Notification Preferences live. @see seedTabPreference
   */
  tab?: string
}

export type LinkTokenResult = SignedTokenResult<LinkTokenClaims>

/**
 * Whether `to` is a path this server may redirect a signed-in manager to.
 *
 * ⚠ **The `/admin/` prefix is the whole open-redirect guard**, and it already
 * refuses a protocol-relative `//host`. A `//` further along is an ordinary
 * query value — `?where[url][like]=https://…` — so refusing one dropped a real
 * destination to the dashboard with nothing said.
 */
export function isAdminPath(to: unknown): to is string {
  return typeof to === 'string' && to.startsWith('/admin/')
}

/**
 * The sign/read pair for one of the two kinds that carry only the base claims.
 * `now` is injectable for deterministic tests.
 */
function baseKind(kind: string, ttlMs: number) {
  return {
    sign: (claims: LoginTokenClaims, secret: string, now: Date = new Date()): Promise<string> =>
      signToken({ ...claims }, { kind, ttlMs }, secret, now),
    /**
     * Inspect a token, distinguishing an authentic-but-expired one from a
     * missing, tampered or wrong-audience one.
     */
    read: async (
      token: null | string | undefined,
      secret: string,
      now: Date = new Date(),
    ): Promise<LoginTokenResult> => {
      const result = await verifyToken<LoginTokenClaims>(token, kind, secret, now)
      if (result.status !== 'valid') return result

      // The signature already proves we minted it; this only catches a token
      // from an older shape of these claims, which is malformed rather than expired.
      const { collection, issuedAt, to, userId } = result.claims
      if (
        typeof collection !== 'string' ||
        typeof issuedAt !== 'number' ||
        userId === undefined ||
        (to !== undefined && !isAdminPath(to))
      ) {
        return { status: 'invalid' }
      }
      return {
        status: 'valid',
        claims: { collection, issuedAt, userId, ...(to !== undefined && { to }) },
      }
    },
  }
}

export const { read: readSigninToken, sign: signSigninToken } = baseKind(
  SIGNIN_TOKEN_KIND,
  SIGNIN_TOKEN_TTL_MS,
)
export const { read: readInviteToken, sign: signInviteToken } = baseKind(
  INVITE_TOKEN_KIND,
  INVITE_TOKEN_TTL_MS,
)

/**
 * Sign a link token. Unlike a sign-in link it is **not single-use**: a reminder
 * is re-read, forwarded to a phone, clicked twice, and each click must still
 * land. It expires, and it stops working for an account that stops qualifying.
 *
 * @param ttlMs - Its lifetime, when the email carrying it promises another.
 */
export function signLinkToken(
  claims: LinkTokenClaims,
  secret: string,
  now: Date = new Date(),
  ttlMs: number = LINK_TOKEN_TTL_MS,
): Promise<string> {
  return signToken({ ...claims }, { kind: LINK_TOKEN_KIND, ttlMs }, secret, now)
}

/** Inspect a link token. See `baseKind`'s `read`. */
export async function readLinkToken(
  token: null | string | undefined,
  secret: string,
  now: Date = new Date(),
): Promise<LinkTokenResult> {
  const result = await verifyToken<LinkTokenClaims>(token, LINK_TOKEN_KIND, secret, now)
  if (result.status !== 'valid') return result

  // As in `baseKind`: the signature proves we minted it, so this only refuses an
  // older claim shape — and a `to` this server would never redirect to.
  const { collection, issuedAt, label, tab, to, userId, verifies } = result.claims
  if (
    typeof collection !== 'string' ||
    typeof issuedAt !== 'number' ||
    userId === undefined ||
    typeof label !== 'string' ||
    !isAdminPath(to) ||
    (verifies !== undefined && typeof verifies !== 'number') ||
    (tab !== undefined && typeof tab !== 'string')
  ) {
    return { status: 'invalid' }
  }
  return {
    status: 'valid',
    claims: {
      collection,
      issuedAt,
      label,
      to,
      userId,
      ...(verifies !== undefined && { verifies }),
      ...(tab !== undefined && { tab }),
    },
  }
}

export interface FollowTokenClaims {
  /** The auth collection `userId` addresses. */
  collection: string
  issuedAt: number
  userId: number | string
  /**
   * The public page to forward to — absolute, `http(s)` only.
   *
   * ⚠ **Signed, so only this server picks it**, and the scheme check is so a
   * signing bug cannot become a `javascript:` or `data:` redirect.
   */
  url: string
}

/** Whether `url` is an absolute web address a follow link may forward to. */
export function isWebUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * Sign a follow link. **It never expires**: it opens a public page anyone can
 * open, and records only that the email reached its reader — a link clicked
 * a year late should still land.
 */
export function signFollowToken(
  claims: FollowTokenClaims,
  secret: string,
  now: Date = new Date(),
): Promise<string> {
  return signToken({ ...claims }, { kind: FOLLOW_TOKEN_KIND, ttlMs: null }, secret, now)
}

/** Inspect a follow token. Anything but a well-formed, authentic one is `invalid`. */
export async function readFollowToken(
  token: null | string | undefined,
  secret: string,
): Promise<{ status: 'invalid' } | { status: 'valid'; claims: FollowTokenClaims }> {
  const result = await verifyToken<FollowTokenClaims>(token, FOLLOW_TOKEN_KIND, secret)
  if (result.status !== 'valid') return { status: 'invalid' }
  const { collection, issuedAt, url, userId } = result.claims
  if (
    typeof collection !== 'string' ||
    typeof issuedAt !== 'number' ||
    userId === undefined ||
    !isWebUrl(url)
  ) {
    return { status: 'invalid' }
  }
  return { status: 'valid', claims: { collection, issuedAt, url, userId } }
}

/** The kinds that open the sign-in page, as the rest of the plugin names them. */
export type LoginTokenKind = 'invite' | 'link' | 'signin'

/** A verified token of any kind, with the claims that kind carries. */
export type LoginToken =
  | { claims: LinkTokenClaims; kind: 'link' }
  | { claims: LoginTokenClaims; kind: 'invite' | 'signin' }

/**
 * Who an expired link was for, and where it led — enough to mail its holder a
 * fresh one, and nothing it could act with. @see renewExpiredLink
 */
export interface ExpiredLinkClaims {
  collection: string
  userId: number | string
  /** The admin page it opened, when it named one. */
  to?: string
}

export type AnyLoginTokenResult =
  | { status: 'expired'; kind: LoginTokenKind; claims?: ExpiredLinkClaims }
  | { status: 'invalid' }
  | { status: 'valid'; token: LoginToken }

const KIND_BY_AUDIENCE: Record<string, LoginTokenKind> = {
  [INVITE_TOKEN_KIND]: 'invite',
  [LINK_TOKEN_KIND]: 'link',
  [SIGNIN_TOKEN_KIND]: 'signin',
}

/**
 * Read a delivered token of whichever kind it is — what the sign-in page and
 * the redeem route both do, so neither needs a route or a parameter per kind.
 *
 * ⚠ **The kind is read off the token's audience before it is verified**, and
 * that is safe because the kind only chooses the reader: that kind's own reader
 * then checks the signature *and the same audience*. A forged audience fails
 * the signature; one naming no login kind — `submission-feedback`, say — picks
 * no reader. So the audiences stay exactly as separate as before: a 30-day
 * page link still cannot be spent as a 15-minute sign-in link.
 */
export async function readAnyLoginToken(
  token: null | string | undefined,
  secret: string,
  now: Date = new Date(),
): Promise<AnyLoginTokenResult> {
  let kind: LoginTokenKind | undefined
  try {
    const { aud } = decodeJwt(token ?? '')
    kind =
      typeof aud === 'string' && Object.hasOwn(KIND_BY_AUDIENCE, aud)
        ? KIND_BY_AUDIENCE[aud]
        : undefined
  } catch {
    // Not a JWT at all.
  }
  if (!kind) return { status: 'invalid' }

  if (kind === 'link') {
    const result = await readLinkToken(token, secret, now)
    if (result.status === 'valid')
      return { status: 'valid', token: { kind, claims: result.claims } }
    return result.status === 'expired' ? expired(kind, result.claims) : result
  }

  const result = await (kind === 'invite' ? readInviteToken : readSigninToken)(token, secret, now)
  if (result.status === 'valid') return { status: 'valid', token: { kind, claims: result.claims } }
  return result.status === 'expired' ? expired(kind, result.claims) : result
}

/** An expired result, carrying who it named only when that reads as one of ours. */
function expired(kind: LoginTokenKind, claims: unknown): AnyLoginTokenResult {
  const { collection, to, userId } = (claims ?? {}) as Partial<LoginTokenClaims>
  const named =
    typeof collection === 'string' && (typeof userId === 'number' || typeof userId === 'string')
  return {
    status: 'expired',
    kind,
    ...(named && { claims: { collection, userId, ...(isAdminPath(to) && { to }) } }),
  }
}
