import { errors, jwtVerify, SignJWT } from 'jose'

/**
 * Signed, self-contained tokens for logged-out email links — a JWT (HS256) over
 * the Payload `secret`, with no server-side store. **The crypto is `jose`'s, not
 * ours**: it is already in the tree as Payload's own dependency, and pinning the
 * same version keeps one copy in the install.
 */

/**
 * The only algorithm signed or accepted, pinned on both sides: a token cannot
 * talk us into `none` or into an asymmetric alg.
 */
const ALGORITHM = 'HS256'

export interface SignedTokenOptions {
  /** Discriminates link types (the JWT audience); verification requires a match. */
  kind: string
  /**
   * Lifetime, or `null` for a token that never expires. Never-expiring suits a
   * narrow, idempotent action clicked arbitrarily late: the reminder unsubscribe
   * link only ever unsubscribes the one registration in its signed claims, and an
   * expiry would break real links months into a course while preventing nothing.
   */
  ttlMs: number | null
}

/**
 * ⚠ **An expired result carries its claims, and they are authentic.** `jose`
 * verifies the signature first and checks the audience before the expiry
 * (`lib/jwt_claims_set.js`), so a token reaching `JWTExpired` is one we signed
 * for this kind. That is what lets an expired link offer a fresh one to the
 * account it names — never what lets it act.
 */
export type SignedTokenResult<T> =
  { status: 'valid'; claims: T } | { status: 'expired'; claims: T } | { status: 'invalid' }

function key(secret: string): Uint8Array {
  return new TextEncoder().encode(secret)
}

/** Sign claims into a token. `now` is injectable for deterministic tests. */
export async function signToken(
  claims: Record<string, unknown>,
  options: SignedTokenOptions,
  secret: string,
  now: Date = new Date(),
): Promise<string> {
  const token = new SignJWT(claims)
    .setProtectedHeader({ alg: ALGORITHM })
    .setAudience(options.kind)
    .setIssuedAt(now)

  if (options.ttlMs !== null) {
    token.setExpirationTime(new Date(now.getTime() + options.ttlMs))
  }

  return token.sign(key(secret))
}

/**
 * Verify a token's signature, audience and expiry. Given several kinds, it accepts any of
 * them, and the verified `aud` claim says which. The claims are returned
 * as-parsed — the caller narrows them (they were self-signed, so the shape is
 * trusted once the signature checks out).
 *
 * Every failure but expiry collapses to `invalid` on purpose: a tampered
 * signature, a wrong audience and a malformed token are the same event to a
 * reader, and distinguishing them in a response would describe our checks to
 * whoever is probing them.
 */
export async function verifyToken<T = Record<string, unknown>>(
  token: string | null | undefined,
  kind: string | string[],
  secret: string,
  now: Date = new Date(),
): Promise<SignedTokenResult<T>> {
  if (!token) return { status: 'invalid' }

  try {
    const { payload } = await jwtVerify(token, key(secret), {
      algorithms: [ALGORITHM],
      audience: kind,
      currentDate: now,
    })
    return { status: 'valid', claims: payload as T }
  } catch (error) {
    // Authentic but aged — the signature and audience passed, only the clock
    // didn't. Callers show a "this link expired" card rather than a 404.
    if (error instanceof errors.JWTExpired) return { status: 'expired', claims: error.payload as T }
    return { status: 'invalid' }
  }
}
