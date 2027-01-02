/**
 * Resend webhook: verify the delivery, then hand a permanent bounce to the
 * caller. No Payload dependency — the route boots Payload only for a bounce.
 *
 * Kept out of the route file because a Next.js route may export only its
 * HTTP methods and config.
 *
 * @see https://resend.com/docs/dashboard/webhooks/verify-webhooks-requests
 */
import type { EmailBouncedEvent, WebhookEventPayload } from 'resend'

import { Resend } from 'resend'

import type { WebhookLogger, WebhookRefusal } from '@/lib/webhooks/delivery'
import { readWebhookDelivery } from '@/lib/webhooks/delivery'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'

const HANDLER = 'resend-webhook'

/**
 * Check a delivery with Resend's own `webhooks.verify`. A delivery carrying no
 * signature at all is malformed rather than forged, so the headers are read
 * here: the SDK's one error cannot tell the two apart.
 */
function verifyDelivery(
  headers: Headers,
  rawBody: string,
  secret: string,
  apiKey: string | undefined,
): null | WebhookRefusal {
  const id = headers.get('svix-id')
  const signature = headers.get('svix-signature')
  const timestamp = headers.get('svix-timestamp')
  if (!id || !signature || !timestamp) {
    return { error: 'missing', reason: 'missing', status: 400 }
  }
  // Verifying makes no API call, but the client refuses to exist without a key.
  if (!apiKey) return { error: 'unconfigured', reason: 'no Resend API key', status: 503 }

  try {
    new Resend(apiKey).webhooks.verify({
      headers: { id, signature, timestamp },
      payload: rawBody,
      webhookSecret: secret,
    })
    return null
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'unverifiable'
    return { error: reason, reason, status: 401 }
  }
}

/**
 * Verify and read one delivery. A late failure is reported, and everything else but a
 * permanent bounce is answered 200 and ignored, so Resend stops retrying it. A
 * verified body is Resend's own, so it is read as the SDK types it.
 *
 * ⚠ **A throw from `onBounce` answers 500**, so Resend retries the delivery.
 * `onBounce` must therefore be safe to run twice for one bounce
 * (`recordEmailBounce` claims each bounce once).
 */
export async function handleResendWebhook({
  apiKey,
  headers,
  logger,
  onBounce,
  rawBody,
  secret,
}: {
  apiKey: string | undefined
  headers: Headers
  logger: WebhookLogger
  onBounce: (bounce: EmailBouncedEvent) => Promise<void>
  rawBody: string
  secret: string | undefined
}): Promise<{ body: Record<string, unknown>; status: number }> {
  const delivery = await readWebhookDelivery({
    handler: HANDLER,
    label: 'Resend',
    logger,
    rawBody,
    secret,
    verify: async (key) => verifyDelivery(headers, rawBody, key, apiKey),
  })
  if (!delivery.ok) return delivery.answer
  const event = delivery.event as WebhookEventPayload

  // Resend can accept a send and refuse it afterwards, over the quota for one, so the caller
  // has already recorded it as delivered. This report is the only trace. No address or
  // subject goes with it: the id finds the email in Resend.
  if (event.type === 'email.failed') {
    reportHandlerFailure({
      extra: { emailId: event.data.email_id, reason: event.data.failed.reason },
      handler: HANDLER,
      logger,
      message: 'Resend accepted an email, then failed to send it',
      report: true,
      status: 200,
    })
    return { status: 200, body: { reported: true } }
  }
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
