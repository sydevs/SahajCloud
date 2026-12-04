/**
 * The Resend webhook: Svix signature verification, and which deliveries reach
 * the bounce handler. Pure — the handler takes the bounce callback, so no
 * Payload boots here; `recordEmailBounce` is the callback the route passes.
 */
import { createHmac } from 'node:crypto'

import { beforeEach, describe, expect, it, vi } from 'vitest'

const reportHandlerFailure = vi.fn()
vi.mock('@/plugins/sentry/handlerFailure', () => ({ reportHandlerFailure }))
vi.mock('@/plugins/storage/previewIsolation', () => ({ isProductionDeployment: () => true }))

const { handleResendWebhook, verifyResendSignature } = await import('@/plugins/email/resendWebhook')

const KEY = Buffer.from('resend-webhook-spec-key-32-bytes')
const SECRET = `whsec_${KEY.toString('base64')}`
const NOW = 1_780_000_000

/** Sign a body as Resend does: base64 HMAC-SHA256 over `id.timestamp.body`. */
const sign = (body: string, { id = 'msg_1', at = NOW, key = KEY } = {}) => ({
  id,
  timestamp: String(at),
  signature: `v1,${createHmac('sha256', key).update(`${id}.${at}.${body}`).digest('base64')}`,
})

const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() }

const bounced = (type = 'Permanent') =>
  JSON.stringify({
    type: 'email.bounced',
    created_at: '2026-12-04T10:00:00.000Z',
    data: {
      email_id: 'em_1',
      to: ['jo@example.com'],
      tags: { kind: 'responsibility', manager: '7' },
      bounce: { type },
    },
  })

const handle = (rawBody: string, { headers = sign(rawBody) } = {}) => {
  const onBounce = vi.fn(async () => {})
  return {
    onBounce,
    result: handleResendWebhook({ headers, logger, now: NOW, onBounce, rawBody, secret: SECRET }),
  }
}

beforeEach(() => {
  reportHandlerFailure.mockClear()
})

describe('verifyResendSignature', () => {
  const verify = (rawBody: string, headers: ReturnType<typeof sign>, now = NOW) =>
    verifyResendSignature({ headers, now, rawBody, secret: SECRET })

  it('accepts a delivery signed with the secret', async () => {
    await expect(verify('{}', sign('{}'))).resolves.toEqual({ ok: true })
  })

  it('accepts any one matching signature, as during a secret rotation', async () => {
    const good = sign('{}')
    const stale = sign('{}', { key: Buffer.from('an-older-key') })
    const headers = { ...good, signature: `${stale.signature} v2,abc ${good.signature}` }

    await expect(verify('{}', headers)).resolves.toEqual({ ok: true })
  })

  it('refuses a body altered after signing, or one signed with another key', async () => {
    await expect(verify('{"a":1}', sign('{}'))).resolves.toEqual({ ok: false, reason: 'mismatch' })
    await expect(verify('{}', sign('{}', { key: Buffer.from('other') }))).resolves.toEqual({
      ok: false,
      reason: 'mismatch',
    })
  })

  it('refuses a delivery outside five minutes, so a captured one cannot be replayed', async () => {
    const headers = sign('{}', { at: NOW - 301 })

    await expect(verify('{}', headers)).resolves.toEqual({ ok: false, reason: 'stale' })
    await expect(verify('{}', headers, NOW - 1)).resolves.toEqual({ ok: true })
  })

  it('names a missing header apart from a malformed timestamp', async () => {
    await expect(verify('{}', { ...sign('{}'), id: '' })).resolves.toEqual({
      ok: false,
      reason: 'missing',
    })
    await expect(verify('{}', { ...sign('{}'), timestamp: 'soon' })).resolves.toEqual({
      ok: false,
      reason: 'malformed',
    })
  })
})

describe('handleResendWebhook', () => {
  it('hands a permanent bounce to the callback, read into its parts', async () => {
    const { onBounce, result } = handle(bounced())

    await expect(result).resolves.toEqual({ status: 200, body: { recorded: true } })
    expect(onBounce).toHaveBeenCalledWith({
      bouncedAt: new Date('2026-12-04T10:00:00.000Z'),
      emailId: 'em_1',
      tags: { kind: 'responsibility', manager: '7' },
      to: ['jo@example.com'],
    })
  })

  it('answers every other event 200 and ignores it, a transient bounce included', async () => {
    for (const body of [bounced('Transient'), JSON.stringify({ type: 'email.delivered' })]) {
      const { onBounce, result } = handle(body)

      await expect(result).resolves.toEqual({ status: 200, body: { ignored: true } })
      expect(onBounce).not.toHaveBeenCalled()
    }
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
      headers: sign(body),
      logger,
      now: NOW,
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
      headers: sign(body),
      logger,
      now: NOW,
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
    await expect(handle('not json').result).resolves.toMatchObject({ status: 400 })
  })
})
