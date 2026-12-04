/**
 * Unit tests for the Resend email adapter's message mapping.
 *
 * The adapter hand-maps Payload's (nodemailer-shaped) `SendEmailOptions` onto
 * Resend's REST payload, so anything it forgets is silently dropped rather than
 * rejected — which is exactly how `attachments` and `replyTo` went missing
 * before #582. These tests pin the mapping.
 *
 * The dev `nodemailerAdapter` needs no equivalent: it spreads `...message`
 * straight into `transport.sendMail()`, so every field passes through natively.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/env', () => ({ serverEnv: { RESEND_API_KEY: undefined } }))

const sendMock = vi.fn()
vi.mock('resend', () => ({
  // A class, not `vi.fn(() => ...)` — the adapter calls `new Resend(key)`.
  Resend: class {
    emails = { send: sendMock }
  },
}))

import { serverEnv } from '@/lib/env'
import { getEmailBrand } from '@/plugins/email/brand'
import { resendAdapter } from '@/plugins/email/resendAdapter'
import { MANAGER_EMAIL_FROM, USER_EMAIL_FROM } from '@/plugins/email/senders'

const env = serverEnv as { RESEND_API_KEY?: string }
const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() }

/** Build the initialized adapter with a stub payload instance. */
function buildAdapter() {
  // The adapter only ever touches `payload.logger`.
  return resendAdapter()({ payload: { logger } } as never)
}

const baseMessage = { subject: 'Hi', to: 'registrant@example.com' }

describe('resendAdapter message mapping', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    env.RESEND_API_KEY = 'test-key-that-is-long-enough'
    sendMock.mockResolvedValue({ data: { id: 'msg_1' }, error: null })
  })

  it('forwards a string attachment (the ICS calendar case)', async () => {
    await buildAdapter().sendEmail({
      ...baseMessage,
      attachments: [
        {
          content: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
          contentType: 'text/calendar',
          filename: 'class.ics',
        },
      ],
    })

    expect(sendMock).toHaveBeenCalledTimes(1)
    expect(sendMock.mock.calls[0][0].attachments).toEqual([
      {
        content: 'BEGIN:VCALENDAR\r\nEND:VCALENDAR',
        contentType: 'text/calendar',
        filename: 'class.ics',
      },
    ])
  })

  it('forwards a Buffer attachment', async () => {
    const content = Buffer.from('bytes')
    await buildAdapter().sendEmail({
      ...baseMessage,
      attachments: [{ content, filename: 'a.bin' }],
    })

    expect(sendMock.mock.calls[0][0].attachments).toEqual([{ content, filename: 'a.bin' }])
  })

  it('drops a stream attachment with a warning rather than sending a bad payload', async () => {
    // Resend's REST API takes no streams. Forwarding one yields an opaque 422.
    const stream = { pipe: () => undefined, readable: true }
    await buildAdapter().sendEmail({
      ...baseMessage,
      attachments: [{ content: stream as never, filename: 'stream.txt' }],
    })

    expect(sendMock.mock.calls[0][0].attachments).toBeUndefined()
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ filename: 'stream.txt' }))
  })

  it('keeps a hosted `path` attachment, which needs no inline content', async () => {
    await buildAdapter().sendEmail({
      ...baseMessage,
      attachments: [{ filename: 'remote.pdf', path: 'https://example.com/a.pdf' }],
    })

    expect(sendMock.mock.calls[0][0].attachments).toEqual([
      { filename: 'remote.pdf', path: 'https://example.com/a.pdf' },
    ])
  })

  it('forwards replyTo, flattening nodemailer Address objects', async () => {
    await buildAdapter().sendEmail({
      ...baseMessage,
      replyTo: { address: 'support@client.org', name: 'Client Support' },
    })

    expect(sendMock.mock.calls[0][0].replyTo).toEqual(['Client Support <support@client.org>'])
  })

  it('quotes a manager-authored name, so a comma cannot split the address', async () => {
    await buildAdapter().sendEmail({
      ...baseMessage,
      replyTo: { address: 'rohan@example.org', name: 'Patil, Rohan' },
    })

    expect(sendMock.mock.calls[0][0].replyTo).toEqual(['"Patil, Rohan" <rohan@example.org>'])
  })

  // nodemailer 10 made every `Address` field optional, so each of these
  // type-checks. The omitted-key shape is the one a caller actually writes.
  it.each([
    ['omits the address key', { name: 'Client Support' }],
    ['spells the address undefined', { address: undefined, name: 'Client Support' }],
    ['carries a group instead', { group: [], name: 'Client Support' }],
  ])('drops a replyTo object that %s', async (_label, replyTo) => {
    await buildAdapter().sendEmail({ ...baseMessage, replyTo })

    expect(sendMock.mock.calls[0][0]).not.toHaveProperty('replyTo')
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ name: 'Client Support' }))
  })

  it('flattens a nested replyTo array, which nodemailer 10 also admits', async () => {
    await buildAdapter().sendEmail({
      ...baseMessage,
      replyTo: [['first@client.org'], { address: 'second@client.org' }],
    })

    expect(sendMock.mock.calls[0][0].replyTo).toEqual(['first@client.org', 'second@client.org'])
  })

  it('forwards a plain-string replyTo', async () => {
    await buildAdapter().sendEmail({ ...baseMessage, replyTo: 'support@client.org' })

    expect(sendMock.mock.calls[0][0].replyTo).toEqual(['support@client.org'])
  })

  it('forwards tags, which the bounce webhook reads back', async () => {
    const tags = [{ name: 'kind', value: 'responsibility' }]
    await buildAdapter().sendEmail({ ...baseMessage, tags } as typeof baseMessage)

    expect(sendMock.mock.calls[0][0].tags).toEqual(tags)
  })

  it('drops a tag that is not a name and a non-empty value', async () => {
    const tags = [{ name: 'kind', value: '' }, { name: 'manager' }, 'project']
    await buildAdapter().sendEmail({ ...baseMessage, tags } as typeof baseMessage)

    expect(sendMock.mock.calls[0][0]).not.toHaveProperty('tags')
  })

  it('omits replyTo, attachments and tags entirely when unset', async () => {
    await buildAdapter().sendEmail({ ...baseMessage, html: '<p>hi</p>' })

    const payload = sendMock.mock.calls[0][0]
    expect(payload).not.toHaveProperty('replyTo')
    expect(payload).not.toHaveProperty('attachments')
    expect(payload).not.toHaveProperty('tags')
  })

  it('throws without sending when the API key is unconfigured', async () => {
    env.RESEND_API_KEY = undefined
    await expect(buildAdapter().sendEmail(baseMessage)).rejects.toThrow()

    expect(sendMock).not.toHaveBeenCalled()
    expect(logger.error).toHaveBeenCalled()
  })

  // A caller reads a throw as "not sent"; returning normally read as delivered.
  it.each([
    [
      'refuses it',
      () => sendMock.mockResolvedValue({ data: null, error: { message: 'no', name: 'x' } }),
    ],
    ['rejects', () => sendMock.mockRejectedValue(new Error('socket hang up'))],
  ])('throws, logging once, when Resend %s', async (_label, arrange) => {
    arrange()
    await expect(buildAdapter().sendEmail(baseMessage)).rejects.toThrow()

    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})

describe('resendAdapter default sender', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    env.RESEND_API_KEY = 'test-key-that-is-long-enough'
    sendMock.mockResolvedValue({ data: { id: 'msg_1' }, error: null })
  })

  it('defaults to the manager address, which Payload auth mail sends as', () => {
    // Nothing else sets `from` on a verification or password-reset send, so this
    // default IS the auth mail's sender. It must be a Resend-verified domain or
    // Resend refuses every send (#790).
    expect(buildAdapter().defaultFromAddress).toBe(MANAGER_EMAIL_FROM)
  })

  it('names the sender from the brand the auth subject line uses', () => {
    expect(buildAdapter().defaultFromName).toBe(getEmailBrand().productName)
  })

  it('falls back to a bare manager address for a message that names no sender', async () => {
    // `defaultFromName` does NOT apply here — Payload composes it only for its
    // own auth mail. A `payload.sendEmail` caller that omits `from` reaches this
    // line instead and gets the address alone: today `VerifyEmbeds` and the
    // event-verification reminder, both manager-facing, so the address is right
    // and only the display name is missing.
    await buildAdapter().sendEmail(baseMessage)

    expect(sendMock.mock.calls[0][0].from).toBe(MANAGER_EMAIL_FROM)
  })

  it('never overrides a sender the caller set', async () => {
    await buildAdapter().sendEmail({ ...baseMessage, from: `Atlas <${USER_EMAIL_FROM}>` })

    expect(sendMock.mock.calls[0][0].from).toBe(`Atlas <${USER_EMAIL_FROM}>`)
  })
})
