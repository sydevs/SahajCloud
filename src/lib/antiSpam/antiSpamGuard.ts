import type { PayloadRequest } from 'payload'

import { isValid as mailcheckerIsValid } from 'mailchecker'
import { z } from 'zod'

import { verifyTurnstileToken } from '@/lib/turnstile/verifyTurnstile'

/**
 * Shared anti-spam checks for the public write surface, as values rather than responses:
 * the write-guard plugin (`@/plugins/writeGuard`) throws a Payload error on a collection
 * write, and the screening jobs read the same verdicts over an already-accepted document
 * (#632). Everything here is cheap; an MX lookup belongs to the async screening job.
 */

/** Machine-readable failure codes, shared with the client apps' error copy. */
export type AntiSpamCode =
  | 'captcha_failed'
  | 'captcha_unavailable'
  | 'invalid_email'
  | 'disposable_email'
  | 'urls_not_allowed'
  // A patch too large or too deeply nested for the content scan to finish. Not
  // the sender's content being wrong — the check being unable to reach all of
  // it, which must refuse rather than pass (see `verifyTurnstileOrFail`: a gate
  // that silently disables itself is worse than no gate).
  | 'content_unscannable'

export interface AntiSpamFailure {
  ok: false
  code: AntiSpamCode
  /** HTTP status the failure maps to (403 captcha verdict, 500 our failure, 400 otherwise). */
  status: number
  /** Human-readable message, safe to show the sender. */
  message: string
  /** The offending field, when the check is per-field (URL scan / email). */
  field?: string
}

export type AntiSpamResult = { ok: true } | AntiSpamFailure

const emailSchema = z.email()

/**
 * Verify a Turnstile token. Cloudflare's verdict (forged / expired / replayed) is a 403 the sender can
 * retry; our own failure (unset secret, unreachable Cloudflare) is a 500 and
 * never a pass — a captcha gate that silently disables itself is worse than
 * no gate.
 */
export async function verifyTurnstileOrFail(
  req: PayloadRequest,
  token: string | null | undefined,
): Promise<AntiSpamResult> {
  // `cf-connecting-ip` is absent on a direct origin hit, which siteverify tolerates
  // (`remoteip` is optional). A client proxying the create is that edge's caller, so it
  // names the visitor in `x-client-ip`, read only from a `clients` caller. Any key holder
  // can set that, the published Atlas key included, so it is a hint, not a binding (#808).
  const forwardedIp = req.user?.collection === 'clients' ? req.headers?.get?.('x-client-ip') : null
  const remoteIp = forwardedIp || req.headers?.get?.('cf-connecting-ip')
  const verification = await verifyTurnstileToken(token ?? '', remoteIp)

  if (verification.success) return { ok: true }

  if (verification.reason === 'rejected') {
    req.payload.logger.warn({
      msg: 'antiSpamGuard: Turnstile token rejected',
      clientId: req.user?.id,
      errorCodes: verification.errorCodes,
    })
    return {
      ok: false,
      code: 'captcha_failed',
      status: 403,
      message: 'Captcha verification failed. Please try again.',
    }
  }

  req.payload.logger.error({
    msg: 'antiSpamGuard: Turnstile verification could not be completed',
    clientId: req.user?.id,
    reason: verification.reason,
  })
  return {
    ok: false,
    code: 'captcha_unavailable',
    status: 500,
    message: 'Could not verify the captcha. Please try again later.',
  }
}

/**
 * Reject an email that is malformed or from a disposable-domain provider
 * (mailchecker's list — the same check the async screening job re-runs, so a
 * sync rejection here is just faster feedback, not the only line of defence).
 * A nullish email passes: optional fields stay optional.
 */
export function checkEmailAllowed(
  email: string | null | undefined,
  field = 'email',
): AntiSpamResult {
  if (email == null || email === '') return { ok: true }

  if (!emailSchema.safeParse(email).success) {
    return {
      ok: false,
      code: 'invalid_email',
      status: 400,
      message: 'Enter a valid email address.',
      field,
    }
  }

  if (!mailcheckerIsValid(email)) {
    return {
      ok: false,
      code: 'disposable_email',
      status: 400,
      message: 'Disposable email addresses are not accepted — use a real address we can reach.',
      field,
    }
  }

  return { ok: true }
}

/**
 * What counts as "a URL" in free text — not a bare-domain matcher, so `e.g.` cannot trip it.
 * The arm that does consume a whole dotted run is what keeps `visitor@gmail.com` from reading
 * as a link (#921); a lookbehind is exact but ~250x slower, so `ab@c.d.spam.com` passes. `\.*`
 * is load-bearing: `.` is in the boundary class, so a run behind a dot has no other start.
 */
const URL_PATTERN =
  /https?:\/\/|www\.[a-z0-9-]|(?<![@a-z0-9.-])\.*[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|info|biz|xyz|site|online|top|club|shop|link|click)\b/i

/**
 * Scan named free-text fields for URLs. Returns the failure naming the first
 * offending field, or ok. Dedicated URL fields (website, onlineUrl, …) are
 * simply not passed in — the caller chooses the scanned set.
 */
export function checkNoUrls(fields: Record<string, unknown>): AntiSpamResult {
  for (const [field, value] of Object.entries(fields)) {
    if (typeof value === 'string' && URL_PATTERN.test(value)) {
      return {
        ok: false,
        code: 'urls_not_allowed',
        status: 400,
        message: `Links are not allowed in "${field}". Use the dedicated website field instead.`,
        field,
      }
    }
  }
  return { ok: true }
}
