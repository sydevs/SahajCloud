/**
 * Resend webhook: verify the delivery, then hand a permanent bounce to the
 * caller. No Payload dependency — the route boots Payload only for a bounce.
 *
 * Kept out of the route file because a Next.js route may export only its
 * HTTP methods and config.
 *
 * Verified by hand rather than with `resend.webhooks.verify`: that needs a
 * Resend client, whose constructor refuses without an API key, and its one
 * thrown error does not tell a missing header (400) from a forged one (401).
 *
 * @see https://resend.com/docs/dashboard/webhooks/verify-webhooks-requests
 */
import { timingSafeEqual } from 'node:crypto'

import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'
import { isProductionDeployment } from '@/plugins/storage/previewIsolation'

const HANDLER = 'resend-webhook'
const TOLERANCE_SECONDS = 300

export interface ResendWebhookLogger {
  error: (obj: object) => void
  info: (obj: object) => void
  warn: (obj: object) => void
}

/** The three headers Resend signs a delivery with (Svix). */
export interface SvixHeaders {
  id: null | string
  signature: null | string
  timestamp: null | string
}

export type ResendVerifyResult =
  { ok: false; reason: 'malformed' | 'mismatch' | 'missing' | 'stale' } | { ok: true }

/**
 * Check a delivery's signature: base64 HMAC-SHA256, keyed with the secret's
 * base64 body, over `<id>.<timestamp>.<raw body>`. The header may list
 * several space-separated `v1,<signature>` entries while a secret rotates; any
 * one matching is enough.
 */
export async function verifyResendSignature({
  headers,
  now = Math.floor(Date.now() / 1000),
  rawBody,
  secret,
}: {
  headers: SvixHeaders
  now?: number
  rawBody: string
  secret: string
}): Promise<ResendVerifyResult> {
  const { id, signature, timestamp } = headers
  if (!id || !signature || !timestamp) return { ok: false, reason: 'missing' }
  const sentAt = Number(timestamp)
  if (!Number.isInteger(sentAt)) return { ok: false, reason: 'malformed' }
  if (Math.abs(now - sentAt) > TOLERANCE_SECONDS) return { ok: false, reason: 'stale' }

  const key = await crypto.subtle.importKey(
    'raw',
    Buffer.from(secret.replace(/^whsec_/, ''), 'base64'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const signed = await crypto.subtle.sign(
    'HMAC',
    key,
    new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`),
  )
  const expected = Buffer.from(signed)
  const matches = signature.split(' ').some((entry) => {
    const [version, value] = entry.split(',')
    if (version !== 'v1' || !value) return false
    const given = Buffer.from(value, 'base64')
    return given.length === expected.length && timingSafeEqual(given, expected)
  })
  return matches ? { ok: true } : { ok: false, reason: 'mismatch' }
}

/** A permanent bounce, as the webhook reports it. */
export interface Bounce {
  bouncedAt: Date
  /** Resend's id for the message. */
  emailId: string
  /** The tags the message was sent with, keyed by name. */
  tags: unknown
  to: string[]
}

/** The bounce a delivery reports, or `null` for any other event. */
function readBounce(event: unknown): Bounce | null {
  if (!event || typeof event !== 'object') return null
  const { created_at: createdAt, data, type } = event as Record<string, unknown>
  if (type !== 'email.bounced' || !data || typeof data !== 'object') return null
  const fields = data as Record<string, unknown>
  // A transient bounce (mailbox full, greylisting) is retried by Resend and
  // says nothing about the address.
  const bounce = fields.bounce as Record<string, unknown> | undefined
  if (bounce?.type !== 'Permanent') return null
  const to = (Array.isArray(fields.to) ? fields.to : [fields.to]).filter(
    (address): address is string => typeof address === 'string',
  )
  if (to.length === 0) return null
  const at = new Date(typeof createdAt === 'string' ? createdAt : Date.now())
  return {
    bouncedAt: Number.isNaN(at.getTime()) ? new Date() : at,
    emailId: typeof fields.email_id === 'string' ? fields.email_id : '',
    tags: fields.tags,
    to,
  }
}

/**
 * Verify and read one delivery. Everything but a permanent bounce is answered
 * 200 and ignored, so Resend stops retrying it.
 *
 * ⚠ **A throw from `onBounce` answers 500**, so Resend retries the delivery.
 * `onBounce` must therefore be safe to run twice for one bounce
 * (`recordEmailBounce` claims each bounce once).
 */
export async function handleResendWebhook({
  headers,
  logger,
  now,
  onBounce,
  rawBody,
  secret,
}: {
  headers: SvixHeaders
  logger: ResendWebhookLogger
  now?: number
  onBounce: (bounce: Bounce) => Promise<void>
  rawBody: string
  secret: string | undefined
}): Promise<{ body: Record<string, unknown>; status: number }> {
  if (!secret) {
    reportHandlerFailure({
      handler: HANDLER,
      // Only production subscribes to the webhook, so a gap elsewhere is expected.
      level: isProductionDeployment() ? 'error' : 'warning',
      logger,
      message: 'Resend webhook secret not configured',
      status: 503,
    })
    return { status: 503, body: { error: 'Webhook secret not configured' } }
  }

  const verified = await verifyResendSignature({ headers, now, rawBody, secret })
  if (!verified.ok) {
    logger.warn({ msg: 'Resend webhook signature verification failed', reason: verified.reason })
    return { status: verified.reason === 'missing' ? 400 : 401, body: { error: verified.reason } }
  }

  let event: unknown
  try {
    event = JSON.parse(rawBody)
  } catch {
    return { status: 400, body: { error: 'Invalid JSON body' } }
  }

  const bounce = readBounce(event)
  if (!bounce) {
    const { data, type } = (event ?? {}) as {
      data?: { bounce?: { type?: unknown } }
      type?: unknown
    }
    // Logged so a change in how Resend words a bounce cannot silence the feature unseen.
    if (type === 'email.bounced') {
      logger.info({ msg: 'Resend bounce ignored, not permanent', bounceType: data?.bounce?.type })
    }
    return { status: 200, body: { ignored: true } }
  }

  try {
    await onBounce(bounce)
  } catch (error) {
    reportHandlerFailure({
      error,
      extra: { emailId: bounce.emailId },
      handler: HANDLER,
      logger,
      message: 'Resend bounce could not be recorded',
      status: 500,
    })
    return { status: 500, body: { error: 'Bounce not recorded' } }
  }
  logger.info({ msg: 'Resend bounce recorded', emailId: bounce.emailId })
  return { status: 200, body: { recorded: true } }
}
