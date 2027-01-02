/**
 * The Resend webhook: Svix signature verification, and which deliveries reach
 * the bounce handler. Pure — the handler takes the bounce callback, so no
 * Payload boots here; `recordEmailBounce` is the callback the route passes.
 *
 * ⚠ **The clock is faked, not injected.** `resend.webhooks.verify` reads `Date.now()`
 * inside `verify`, so the freshness window can only be moved from outside.
 */
import { createHmac } from 'node:crypto'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const reportHandlerFailure = vi.fn()
vi.mock('@/plugins/sentry/handlerFailure', () => ({ reportHandlerFailure }))
vi.mock('@/plugins/storage/previewIsolation', () => ({ isProductionDeployment: () => true }))

const { handleResendWebhook } = await import('@/plugins/email/resendWebhook')

const KEY = Buffer.from('resend-webhook-spec-key-32-bytes')
const SECRET = `whsec_${KEY.toString('base64')}`
const NOW = 1_780_000_000
// Verifying calls no API; the SDK's client only refuses to exist without a key.
const API_KEY = 're_spec'

/** Sign a body as Resend does: base64 HMAC-SHA256 over `id.timestamp.body`. */
const sign = (body: string, { id = 'msg_1', at = NOW, key = KEY } = {}) => ({
  id,
  timestamp: String(at),
  signature: `v1,${createHmac('sha256', key).update(`${id}.${at}.${body}`).digest('base64')}`,
})

type Signed = ReturnType<typeof sign>

/** The request headers Resend sends a signed delivery with. */
const svix = ({ id, signature, timestamp }: Signed) =>
  new Headers({ 'svix-id': id, 'svix-signature': signature, 'svix-timestamp': timestamp })

const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() }

const bounceEvent = (type = 'Permanent') => ({
  type: 'email.bounced',
  created_at: '2026-12-04T10:00:00.000Z',
  data: {
    email_id: 'em_1',
    to: ['jo@example.com'],
    tags: { kind: 'responsibility', manager: '7' },
    bounce: { type },
  },
})

const bounced = (type = 'Permanent') => JSON.stringify(bounceEvent(type))

const handle = (rawBody: string, { headers = sign(rawBody) } = {}) => {
  const onBounce = vi.fn(async () => {})
  return {
    onBounce,
    result: handleResendWebhook({
      apiKey: API_KEY,
      headers: svix(headers),
      logger,
      onBounce,
      rawBody,
      secret: SECRET,
    }),
  }
}

beforeEach(() => {
  reportHandlerFailure.mockClear()
  vi.useFakeTimers()
  vi.setSystemTime(NOW * 1000)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('handleResendWebhook signature verification', () => {
  const status = async (rawBody: string, headers: Signed) =>
    (await handle(rawBody, { headers }).result).status

  it('accepts any one matching signature, as during a secret rotation', async () => {
    const body = bounced()
    const good = sign(body)
    const stale = sign(body, { key: Buffer.from('an-older-key') })

    await expect(
      status(body, { ...good, signature: `${stale.signature} v2,abc ${good.signature}` }),
    ).resolves.toBe(200)
  })

  it('refuses a body altered after signing, or one signed with another key', async () => {
    const body = bounced()

    await expect(status(body, sign('{}'))).resolves.toBe(401)
    await expect(status(body, sign(body, { key: Buffer.from('other') }))).resolves.toBe(401)
  })

  it('refuses a delivery outside five minutes, so a captured one cannot be replayed', async () => {
    const body = bounced()
    const headers = sign(body, { at: NOW - 301 })

    await expect(status(body, headers)).resolves.toBe(401)
    vi.setSystemTime((NOW - 1) * 1000)
    await expect(status(body, headers)).resolves.toBe(200)
  })

  it('names a missing header apart from a malformed timestamp', async () => {
    const body = bounced()

    await expect(status(body, { ...sign(body), id: '' })).resolves.toBe(400)
    await expect(status(body, { ...sign(body), timestamp: 'soon' })).resolves.toBe(401)
  })
})

describe('handleResendWebhook', () => {
  it('hands a permanent bounce to the callback as Resend sent it', async () => {
    const { onBounce, result } = handle(bounced())

    await expect(result).resolves.toEqual({ status: 200, body: { recorded: true } })
    expect(onBounce).toHaveBeenCalledWith(bounceEvent())
  })

  it('answers every other event 200 and ignores it, a transient bounce included', async () => {
    for (const body of [bounced('Transient'), JSON.stringify({ type: 'email.delivered' })]) {
      const { onBounce, result } = handle(body)

      await expect(result).resolves.toEqual({ status: 200, body: { ignored: true } })
      expect(onBounce).not.toHaveBeenCalled()
    }
  })

  it('reports an email Resend accepted and then failed, naming no recipient', async () => {
    const { onBounce, result } = handle(
      JSON.stringify({
        type: 'email.failed',
        created_at: '2027-01-01T07:30:00.000Z',
        data: {
          email_id: 'em_2',
          to: ['jo@example.com'],
          failed: { reason: 'reached_daily_quota' },
        },
      }),
    )

    await expect(result).resolves.toEqual({ status: 200, body: { reported: true } })
    expect(onBounce).not.toHaveBeenCalled()
    expect(reportHandlerFailure).toHaveBeenCalledWith(
      expect.objectContaining({
        extra: { emailId: 'em_2', reason: 'reached_daily_quota' },
        report: true,
      }),
    )
  })

  it('refuses an unsigned delivery 400, and a wrongly signed one 401', async () => {
    const body = bounced()

    await expect(
      handle(body, { headers: { ...sign(body), signature: '' } }).result,
    ).resolves.toMatchObject({
      status: 400,
    })
    await expect(handle(body, { headers: sign('{}') }).result).resolves.toMatchObject({
      status: 401,
    })
  })

  it('answers 503 and reports it when no secret is configured', async () => {
    const body = bounced()
    const onBounce = vi.fn(async () => {})

    const result = await handleResendWebhook({
      apiKey: API_KEY,
      headers: svix(sign(body)),
      logger,
      onBounce,
      rawBody: body,
      secret: undefined,
    })

    expect(result.status).toBe(503)
    expect(onBounce).not.toHaveBeenCalled()
    expect(reportHandlerFailure).toHaveBeenCalledWith(expect.objectContaining({ level: 'error' }))
  })

  it('answers 500 when the bounce cannot be recorded, so Resend retries it', async () => {
    const body = bounced()
    const onBounce = vi.fn(async () => {
      throw new Error('database down')
    })

    const result = await handleResendWebhook({
      apiKey: API_KEY,
      headers: svix(sign(body)),
      logger,
      onBounce,
      rawBody: body,
      secret: SECRET,
    })

    expect(result.status).toBe(500)
    expect(reportHandlerFailure).toHaveBeenCalledWith(
      expect.objectContaining({ extra: { emailId: 'em_1' }, status: 500 }),
    )
  })

  it('refuses a signed body that is not JSON', async () => {
    await expect(handle('not json').result).resolves.toMatchObject({ status: 401 })
  })

  it('answers 503 when no Resend API key is configured', async () => {
    const body = bounced()
    const result = await handleResendWebhook({
      apiKey: undefined,
      headers: svix(sign(body)),
      logger,
      onBounce: vi.fn(async () => {}),
      rawBody: body,
      secret: SECRET,
    })

    expect(result.status).toBe(503)
  })
})
