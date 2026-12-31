/**
 * Server-side Cloudflare Turnstile verification.
 *
 * A captcha token proves a *browser* solved the challenge; only the siteverify call proves the
 * token is real, unexpired and unspent. Tokens are single-use, so a replay fails like a forgery.
 *
 * https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 *
 * **Fails closed.** An unset `TURNSTILE_SECRET_KEY`, a network error, a non-2xx or a body we
 * cannot parse all return `{ success: false }` with a reason, never a pass. No dev/test bypass,
 * deliberately: a captcha gate that silently disables itself when misconfigured is worse than
 * none, because nothing surfaces it. Use Cloudflare's always-passes test key locally — see
 * `.env.example`.
 */
import { z } from 'zod'

import { serverEnv } from '@/lib/env/server'

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'

/** Cloudflare can be slow under load; bound the wait so a hung call can't hold the request open. */
const VERIFY_TIMEOUT_MS = 10_000

/**
 * Why a verification failed. `error-codes` are Cloudflare's own (e.g.
 * `invalid-input-response`, `timeout-or-duplicate` for a reused token); the
 * `reason` distinguishes our own local failures from Cloudflare's verdict so a
 * misconfiguration is visible in the logs rather than looking like a bad token.
 */
export type TurnstileVerification =
  | { success: true }
  | {
      success: false
      /** Where the failure came from: our config, the network, or Cloudflare's verdict. */
      reason: 'not-configured' | 'request-failed' | 'rejected'
      /** Cloudflare's `error-codes`, when it returned a verdict. */
      errorCodes?: string[]
    }

/**
 * The fields we consume, parsed rather than asserted: a renamed one is our broken
 * contract, and must reach `request-failed`, never a visitor's `rejected`. Zod
 * strips the rest (`challenge_ts`, `hostname`, `action`, `cdata`), so Cloudflare
 * may add fields freely.
 */
const SiteverifySchema = z.object({
  success: z.boolean(),
  'error-codes': z.array(z.string()).default([]),
})

/**
 * Verify a Turnstile token against Cloudflare.
 *
 * @param token - The `cf-turnstile-response` token the widget produced.
 * @param remoteIp - The visitor's IP (`x-client-ip` from a proxying client, else
 *   `CF-Connecting-IP`), when known. Optional
 *   per Cloudflare; passing it lets them factor the client address into the
 *   verdict.
 */
export async function verifyTurnstileToken(
  token: string,
  remoteIp?: string | null,
): Promise<TurnstileVerification> {
  const secret = serverEnv.TURNSTILE_SECRET_KEY
  if (!secret) return { success: false, reason: 'not-configured' }

  const body = new URLSearchParams({ secret, response: token })
  if (remoteIp) body.set('remoteip', remoteIp)

  try {
    const response = await fetch(SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS),
    })
    if (!response.ok) return { success: false, reason: 'request-failed' }
    const result = SiteverifySchema.parse(await response.json())
    if (result.success) return { success: true }
    return { success: false, reason: 'rejected', errorCodes: result['error-codes'] }
  } catch {
    // Network error, timeout, or a body we cannot read — indistinguishable from
    // here, and all equally "we could not confirm this token".
    return { success: false, reason: 'request-failed' }
  }
}
