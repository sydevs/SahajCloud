/**
 * The preamble every signed webhook route answers before it reads its own
 * event: no secret configured, a delivery that is not the sender's, a body that
 * is not JSON. Each handler then holds only its event logic.
 */
import type { Payload } from 'payload'

import { serverEnv } from '@/lib/env'
import { createWorkerSafeLogger } from '@/lib/logger/workerSafeLogger'
import type { CaptureLevel } from '@/plugins/sentry/capture'
import { reportHandlerFailure } from '@/plugins/sentry/handlerFailure'
import { isProductionDeployment } from '@/plugins/storage/previewIsolation'

/** What both webhook handlers log through, and what `reportHandlerFailure` takes. */
export type WebhookLogger = Pick<Payload['logger'], 'error' | 'info' | 'warn'>

/**
 * One logger per module, shared by both webhook routes: neither boots Payload
 * until an event needs it, so neither can log through `payload.logger`.
 *
 * ⚠ The cast is because `createWorkerSafeLogger` is typed as `Config['logger']`
 * — a union including option shapes and `undefined` — while at runtime it
 * returns the Pino-compatible instance this type names.
 */
export const webhookLogger = createWorkerSafeLogger(
  serverEnv.NEXT_PUBLIC_LOG_LEVEL ?? 'info',
) as unknown as WebhookLogger

/**
 * A missing secret or credential is the deployment's own gap: an answer on a
 * preview or locally, where nothing configures them, and an incident in
 * production. Same rule as a job's (`src/jobs/TranscribeRecording/`).
 */
export const configGapLevel = (): CaptureLevel => (isProductionDeployment() ? 'error' : 'warning')

/** Why a delivery was refused: the line to log, and the answer to send. */
export interface WebhookRefusal {
  /** The caller's own `error` value. */
  error: string
  /** Logged beside the shared message, so one line names every refusal. */
  reason: string
  status: number
}

export type WebhookDelivery =
  | { answer: { body: Record<string, unknown>; status: number }; ok: false }
  | { event: unknown; ok: true }

/**
 * Check a delivery and parse it, or answer the refusal the caller should send.
 *
 * `verify` owns the scheme and the status its failures carry — the two senders
 * sign differently and split 400 from 401 differently. Everything around it is
 * the same for both.
 */
export async function readWebhookDelivery({
  handler,
  label,
  logger,
  rawBody,
  secret,
  verify,
}: {
  /** Which route, for the Sentry tag — `resend-webhook`. */
  handler: string
  /** The sender, named in every line this logs — `Resend`. */
  label: string
  logger: WebhookLogger
  rawBody: string
  secret: string | undefined
  verify: (secret: string) => Promise<null | WebhookRefusal>
}): Promise<WebhookDelivery> {
  if (!secret) {
    reportHandlerFailure({
      handler,
      level: configGapLevel(),
      logger,
      message: `${label} webhook secret not configured`,
      status: 503,
    })
    return { ok: false, answer: { status: 503, body: { error: 'Webhook secret not configured' } } }
  }

  const refusal = await verify(secret)
  if (refusal) {
    logger.warn({ msg: `${label} webhook signature verification failed`, reason: refusal.reason })
    return { ok: false, answer: { status: refusal.status, body: { error: refusal.error } } }
  }

  try {
    return { ok: true, event: JSON.parse(rawBody) }
  } catch {
    return { ok: false, answer: { status: 400, body: { error: 'Invalid JSON body' } } }
  }
}
