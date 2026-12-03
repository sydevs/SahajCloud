/**
 * The "Need help?" form's send (`POST /api/managers/help-request`).
 *
 * The handler is called directly, as `set-project-endpoint.int.spec.ts` does.
 * The send is inline, so `payload.sendEmail` is what each case reads — there is
 * no queue between the request and the mail.
 */
import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'

import { HELP_REQUEST_SOURCE, helpRequest } from '@/collections/Managers/endpoints/helpRequest'
import { CONTACT_EMAIL, HELP_MESSAGE_MAX } from '@/lib/contact'
import type { Manager } from '@/payload-types'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

type Caller = Omit<Partial<Manager>, 'collection'> & { id: number | string; collection: string }

describe('Need help? (POST /api/managers/help-request)', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let manager: Manager

  const call = async (body: unknown, user: Caller | null) => {
    const req = {
      payload,
      user,
      locale: 'en',
      headers: new Headers({ 'content-type': 'application/json', 'user-agent': 'SpecAgent/1.0' }),
      context: {},
      json: async () => body,
    } as unknown as PayloadRequest
    const response = (await helpRequest.handler(req)) as Response
    return { status: response.status, body: await response.json() }
  }

  const asManager = (m: Manager): Caller => ({ ...m, collection: 'managers' })

  /** Every case that reaches the send stubs it, so no case mails anything. */
  const stubSend = () => {
    const sendEmail = vi.spyOn(payload, 'sendEmail').mockResolvedValue({} as never)
    onTestFinished(() => sendEmail.mockRestore())
    return sendEmail
  }

  beforeAll(async () => {
    ;({ payload, cleanup } = await createTestEnvironment())
    manager = await testData.createManager(payload, { name: 'Asha Patel' })
  })

  afterAll(async () => {
    await cleanup()
  })

  it('refuses anyone but an active manager, and mails nothing', async () => {
    const sendEmail = stubSend()
    const message = { message: 'Help!' }
    expect((await call(message, null)).status).toBe(403)
    expect((await call(message, { id: 1, collection: 'clients' })).status).toBe(403)

    const inactive = await testData.createManager(payload, { type: 'inactive' })
    expect((await call(message, asManager(inactive))).status).toBe(403)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it('refuses a blank message', async () => {
    const res = await call({ message: '   ' }, asManager(manager))
    expect(res.status).toBe(400)
  })

  it('refuses a message past the limit, naming the bound it enforces', async () => {
    const sendEmail = stubSend()
    const res = await call({ message: 'x'.repeat(HELP_MESSAGE_MAX + 1) }, asManager(manager))

    expect(res.status).toBe(400)
    expect(sendEmail).not.toHaveBeenCalled()
    expect((res.body as { errors: { message: string }[] }).errors[0]?.message).toContain(
      String(HELP_MESSAGE_MAX),
    )
  })

  it('accepts a message exactly at the limit', async () => {
    stubSend()
    expect((await call({ message: 'x'.repeat(HELP_MESSAGE_MAX) }, asManager(manager))).status).toBe(
      200,
    )
  })

  it('emails support as the caller, whatever the body claims', async () => {
    const sendEmail = stubSend()
    const res = await call(
      {
        message: '  I cannot publish my event.  ',
        pageUrl: 'https://cloud.sydevelopers.com/admin/collections/events/7',
        locale: 'cs',
        senderEmail: 'someone-else@example.com',
      },
      asManager(manager),
    )

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })

    expect(sendEmail).toHaveBeenCalledOnce()
    const [mail] = sendEmail.mock.calls[0]!
    expect(mail).toMatchObject({
      to: CONTACT_EMAIL,
      replyTo: manager.email,
      subject: `[${HELP_REQUEST_SOURCE}] Need help? — Asha Patel`,
    })
    expect(mail?.text).toContain('I cannot publish my event.')
    expect(mail?.text).toContain('https://cloud.sydevelopers.com/admin/collections/events/7')
    expect(mail?.text).toContain('SpecAgent/1.0')
    expect(mail?.text).not.toContain('someone-else@example.com')
  })

  /**
   * The tail marker is what shows the cut, rather than a length: the context
   * reaches the assertion through the rendered mail, where line layout is the
   * template's business and the marker's presence is not.
   */
  it('cuts overlong context rather than refusing the message', async () => {
    const sendEmail = stubSend()
    const res = await call(
      { message: 'Help.', pageUrl: `https://cloud.test/admin?${'x'.repeat(3000)}CUTMARKER` },
      asManager(manager),
    )

    expect(res.status).toBe(200)
    expect(sendEmail).toHaveBeenCalledOnce()
    expect(sendEmail.mock.calls[0]![0]?.text).not.toContain('CUTMARKER')
  })

  it('answers 500 when the send fails, so the form keeps the address in view', async () => {
    const sendEmail = vi.spyOn(payload, 'sendEmail').mockRejectedValue(new Error('Resend down'))
    onTestFinished(() => sendEmail.mockRestore())

    const res = await call({ message: 'Hello?' }, asManager(manager))

    expect(res.status).toBe(500)
    expect((res.body as { errors: { message: string }[] }).errors[0]?.message).toBe(
      'Your message could not be sent.',
    )
  })
})
