/**
 * POST /api/webhooks/resend
 *
 * Resend's delivery events. Only a permanent bounce does anything: it flags the
 * manager's address and, for a responsibility email, tells someone who can
 * correct it (`recordEmailBounce`). Only production subscribes, so elsewhere
 * the route answers 503 for want of a secret.
 *
 * Verification and parsing live in `src/plugins/email/resendWebhook.ts`.
 */
import type { NextRequest } from 'next/server'

import { NextResponse } from 'next/server'
import { getPayload } from 'payload'

import { recordEmailBounce } from '@/collections/Managers/emailBounce'
import { serverEnv } from '@/lib/env'
import { createWorkerSafeLogger } from '@/lib/logger/workerSafeLogger'
import { handleResendWebhook, type ResendWebhookLogger } from '@/plugins/email/resendWebhook'

import config from '@payload-config'

// Payload boots only for a bounce: every other event is answered from the body.
const logger = createWorkerSafeLogger(
  serverEnv.NEXT_PUBLIC_LOG_LEVEL ?? 'info',
) as unknown as ResendWebhookLogger

export async function POST(request: NextRequest): Promise<NextResponse> {
  // Read as text first: the signature covers the raw bytes.
  const rawBody = await request.text()
  const result = await handleResendWebhook({
    headers: {
      id: request.headers.get('svix-id'),
      signature: request.headers.get('svix-signature'),
      timestamp: request.headers.get('svix-timestamp'),
    },
    logger,
    onBounce: async (bounce) =>
      recordEmailBounce({ bounce, payload: await getPayload({ config }) }),
    rawBody,
    secret: serverEnv.RESEND_WEBHOOK_SECRET,
  })
  return NextResponse.json(result.body, { status: result.status })
}
