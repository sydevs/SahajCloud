/**
 * Resend webhook: verify the delivery, then hand a permanent bounce to the
 * caller. No Payload dependency — the route boots Payload only for a bounce.
 *
 * Kept out of the route file because a Next.js route may export only its
 * HTTP methods and config.
 *
 * Verification is `standardwebhooks`, the Standard Webhooks reference
 * implementation Resend's own SDK verifies with, reached directly rather than
 * through `resend.webhooks.verify`: that needs a Resend client, whose
 * constructor refuses without an API key, and its one thrown error does not
 * tell a missing header (400) from a forged one (401).
 *
 * @see https://resend.com/docs/dashboard/webhooks/verify-webhooks-requests
 */
import type { EmailBouncedEvent, WebhookEventPayload } from 'resend'

import { Webhook, WebhookVerificationError } from 'standardwebhooks'

import type { WebhookLogger, WebhookRefusal } from '@/lib/endpoints/webhookDelivery'
import { readWebhookDelivery } from '@/lib/endpoints/webhookDelivery'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'

const HANDLER = 'resend-webhook'

/** A permanent bounce, as Resend's SDK types the event. */
export type Bounce = EmailBouncedEvent

/**
 * Check a delivery against the secret, as `standardwebhooks` spells the scheme.
 *
 * A delivery carrying no signature at all is malformed rather than forged, so
 * the three headers are read here and not left to the library, whose one error
 * class cannot tell the two apart.
 */
function verifySvix(headers: Headers, rawBody: string, secret: string): null | WebhookRefusal {
  const id = headers.get('svix-id')
  const signature = headers.get('svix-signature')
  const timestamp = headers.get('svix-timestamp')
  if (!id || !signature || !timestamp) {
    return { error: 'missing', reason: 'missing', status: 400 }
  }

  try {
    new Webhook(secret).verify(
      rawBody,
      { 'webhook-id': id, 'webhook-signature': signature, 'webhook-timestamp': timestamp },
      // The body is parsed by the caller, so a signed delivery that is not JSON
      // still answers 400 rather than throwing out of verification.
      { jsonParse: false },
    )
    return null
  } catch (error) {
    // A secret that is not base64 throws from the constructor instead, which
    // without this reads as a forged delivery.
    const reason = error instanceof WebhookVerificationError ? error.message : 'secret unreadable'
    return { error: reason, reason, status: 401 }
  }
}

/**
 * Verify and read one delivery. Everything but a permanent bounce is answered
 * 200 and ignored, so Resend stops retrying it. A verified body is Resend's
 * own, so it is read as the SDK types it.
 *
 * ⚠ **A throw from `onBounce` answers 500**, so Resend retries the delivery.
 * `onBounce` must therefore be safe to run twice for one bounce
 * (`recordEmailBounce` claims each bounce once).
 */
export async function handleResendWebhook({
  headers,
  logger,
  onBounce,
  rawBody,
  secret,
}: {
  headers: Headers
  logger: WebhookLogger
  onBounce: (bounce: Bounce) => Promise<void>
  rawBody: string
  secret: string | undefined
}): Promise<{ body: Record<string, unknown>; status: number }> {
  const delivery = await readWebhookDelivery({
    handler: HANDLER,
    label: 'Resend',
    logger,
    rawBody,
    secret,
    verify: async (key) => verifySvix(headers, rawBody, key),
  })
  if (!delivery.ok) return delivery.answer
  const event = delivery.event as WebhookEventPayload

  if (event.type !== 'email.bounced') return { status: 200, body: { ignored: true } }
  // A transient bounce (mailbox full, greylisting) is retried by Resend and says
  // nothing about the address. Logged, so a change in how Resend words a
  // permanent one cannot silence the feature unseen.
  if (event.data.bounce.type !== 'Permanent') {
    logger.info({ msg: 'Resend bounce ignored, not permanent', bounceType: event.data.bounce.type })
    return { status: 200, body: { ignored: true } }
  }

  const emailId = event.data.email_id
  try {
    await onBounce(event)
  } catch (error) {
    reportHandlerFailure({
      error,
      extra: { emailId },
      handler: HANDLER,
      logger,
      message: 'Resend bounce could not be recorded',
      status: 500,
    })
    return { status: 500, body: { error: 'Bounce not recorded' } }
  }
  logger.info({ msg: 'Resend bounce recorded', emailId })
  return { status: 200, body: { recorded: true } }
}
