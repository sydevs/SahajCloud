/**
 * Our wrapper around Payload's Resend adapter (`@payloadcms/email-resend`): what
 * it adds — Reply-To display names, the no-key refusal, a failure reaching
 * Sentry — and the defaults Payload's own auth mail sends with. The request is
 * read where it leaves, at `fetch`, so the official mapping is covered too.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/env', () => ({ serverEnv: { RESEND_API_KEY: undefined } }))
const capture = vi.fn()
vi.mock('@/plugins/sentry/capture', () => ({ capture }))

const { serverEnv } = await import('@/lib/env')
const { getEmailBrand } = await import('@/plugins/email/brand')
const { isQuotaError, resendAdapter } = await import('@/plugins/email/resendAdapter')
const { MANAGER_EMAIL_FROM, USER_EMAIL_FROM } = await import('@/plugins/email/senders')

const env = serverEnv as { RESEND_API_KEY?: string }
const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn() }
const fetchMock = vi.fn()

/** Build the initialized adapter with a stub payload instance. */
const buildAdapter = () => resendAdapter()({ payload: { logger } } as never)

/** The JSON body of the one request sent to Resend. */
const sentBody = () => JSON.parse(fetchMock.mock.calls[0]![1].body as string)

const baseMessage = { subject: 'Hi', to: 'registrant@example.com' }

beforeEach(() => {
  vi.clearAllMocks()
  env.RESEND_API_KEY = 'test-key-that-is-long-enough'
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ id: 'msg_1' }), { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('resendAdapter Reply-To', () => {
  it('keeps a name, quoting one a comma would split', async () => {
    await buildAdapter().sendEmail({
      ...baseMessage,
      replyTo: [
        { address: 'support@client.org', name: 'Client Support' },
        { address: 'rohan@example.org', name: 'Patil, Rohan' },
      ],
    })

    expect(sentBody().reply_to).toEqual([
      'Client Support <support@client.org>',
      '"Patil, Rohan" <rohan@example.org>',
    ])
  })

  // nodemailer 10 made every `Address` field optional, so each of these
  // type-checks. The omitted-key shape is the one a caller actually writes.
  it.each([
    ['omits the address key', { name: 'Client Support' }],
    ['spells the address undefined', { address: undefined, name: 'Client Support' }],
    ['carries a group instead', { group: [], name: 'Client Support' }],
  ])('drops a replyTo object that %s', async (_label, replyTo) => {
    await buildAdapter().sendEmail({ ...baseMessage, replyTo })

    expect(sentBody().reply_to).toBeFalsy()
    expect(logger.warn).toHaveBeenCalledWith(expect.objectContaining({ name: 'Client Support' }))
  })

  it('flattens a nested replyTo array, which nodemailer 10 also admits', async () => {
    await buildAdapter().sendEmail({
      ...baseMessage,
      replyTo: [['first@client.org'], { address: 'second@client.org' }],
    })

    expect(sentBody().reply_to).toEqual(['first@client.org', 'second@client.org'])
  })
})

describe('resendAdapter failures', () => {
  it('throws without sending when the API key is unconfigured', async () => {
    env.RESEND_API_KEY = undefined
    await expect(buildAdapter().sendEmail(baseMessage)).rejects.toThrow()

    expect(fetchMock).not.toHaveBeenCalled()
    expect(capture).toHaveBeenCalledTimes(1)
  })

  // A caller reads a throw as "not sent"; returning normally read as delivered.
  it.each([
    [
      'refuses it',
      () =>
        fetchMock.mockResolvedValue(
          new Response(JSON.stringify({ message: 'no', name: 'x', statusCode: 422 }), {
            status: 422,
          }),
        ),
    ],
    ['cannot be reached', () => fetchMock.mockRejectedValue(new Error('socket hang up'))],
  ])('throws, and reports it once, when Resend %s', async (_label, arrange) => {
    arrange()
    await expect(buildAdapter().sendEmail(baseMessage)).rejects.toThrow()

    expect(capture).toHaveBeenCalledTimes(1)
  })

  // The digest run stops on this, and reads it out of the official adapter's own wording.
  it.each([
    ['daily_quota_exceeded', true],
    ['monthly_quota_exceeded', true],
    ['rate_limit_exceeded', false],
  ])('tells a spent quota from any other refusal: %s', async (name, spent) => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: 'No.', name, statusCode: 429 }), { status: 429 }),
    )
    const error = await buildAdapter()
      .sendEmail(baseMessage)
      .catch((thrown: unknown) => thrown)

    expect(isQuotaError(error)).toBe(spent)
  })
})

describe('resendAdapter default sender', () => {
  it('defaults to the manager address, which Payload auth mail sends as', () => {
    // It must be a Resend-verified domain or Resend refuses every send (#790).
    expect(buildAdapter().defaultFromAddress).toBe(MANAGER_EMAIL_FROM)
  })

  it('names a message that names no sender from the manager brand', async () => {
    await buildAdapter().sendEmail(baseMessage)

    expect(sentBody().from).toBe(`${getEmailBrand().productName} <${MANAGER_EMAIL_FROM}>`)
  })

  it('never overrides a sender the caller set', async () => {
    await buildAdapter().sendEmail({ ...baseMessage, from: `Atlas <${USER_EMAIL_FROM}>` })

    expect(sentBody().from).toBe(`Atlas <${USER_EMAIL_FROM}>`)
  })
})
