/**
 * The "Need help?" form's send (`POST /api/managers/help-request`) and the
 * `sendHelpRequest` job behind it.
 *
 * The handler is called directly, as `set-project-endpoint.int.spec.ts` does,
 * and the task through `runTaskHandler`: `runQueueSoon` stands down under
 * `NODE_ENV=test`, so nothing races the assertions.
 */
import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'

import { helpRequest } from '@/collections/Managers/endpoints/helpRequest'
import { HELP_REQUEST_SOURCE, SendHelpRequest } from '@/jobs/SendHelpRequest/SendHelpRequest'
import { CONTACT_EMAIL } from '@/lib/contact'
import type { Manager } from '@/payload-types'

import { runTaskHandler } from '../utils/taskRunner'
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

  const queuedFor = async (email: string) =>
    (
      await payload.find({
        collection: 'payload-jobs',
        where: { taskSlug: { equals: 'sendHelpRequest' } },
        limit: 100,
      })
    ).docs.filter((job) => (job.input as { senderEmail?: string })?.senderEmail === email)

  beforeAll(async () => {
    ;({ payload, cleanup } = await createTestEnvironment())
    manager = await testData.createManager(payload, { name: 'Asha Patel' })
  })

  afterAll(async () => {
    await cleanup()
  })

  it('refuses anyone but an active manager', async () => {
    const message = { message: 'Help!' }
    expect((await call(message, null)).status).toBe(403)
    expect((await call(message, { id: 1, collection: 'clients' })).status).toBe(403)

    const inactive = await testData.createManager(payload, { type: 'inactive' })
    expect((await call(message, asManager(inactive))).status).toBe(403)
    expect(await queuedFor(inactive.email)).toHaveLength(0)
  })

  it('refuses a blank message', async () => {
    const res = await call({ message: '   ' }, asManager(manager))
    expect(res.status).toBe(400)
  })

  it('queues the email as the caller, whatever the body claims', async () => {
    const res = await call(
      {
        message: '  I cannot publish my event.  ',
        path: 'https://cloud.sydevelopers.com/admin/collections/events/7',
        locale: 'cs',
        senderEmail: 'someone-else@example.com',
      },
      asManager(manager),
    )

    expect(res.status).toBe(200)
    expect(res.body).toEqual({ ok: true })
    expect(await queuedFor('someone-else@example.com')).toHaveLength(0)

    const [job] = await queuedFor(manager.email)
    expect(job?.queue).toBe('default')
    expect(job?.input).toMatchObject({
      senderName: 'Asha Patel',
      senderEmail: manager.email,
      message: 'I cannot publish my event.',
      path: 'https://cloud.sydevelopers.com/admin/collections/events/7',
      locale: 'cs',
      userAgent: 'SpecAgent/1.0',
    })
  })

  it('cuts overlong context rather than refusing the message', async () => {
    const other = await testData.createManager(payload, { name: 'Long Url' })
    const res = await call(
      { message: 'Help.', path: `/admin?${'x'.repeat(3000)}` },
      asManager(other),
    )

    expect(res.status).toBe(200)
    const [job] = await queuedFor(other.email)
    expect((job?.input as { path: string }).path).toHaveLength(2000)
  })

  it('emails the support inbox with Reply-To set to the manager', async () => {
    const sendEmail = vi.spyOn(payload, 'sendEmail').mockResolvedValue({} as never)
    onTestFinished(() => sendEmail.mockRestore())

    await runTaskHandler(SendHelpRequest, {
      payload,
      input: {
        senderName: 'Asha Patel',
        senderEmail: manager.email,
        message: 'I cannot publish my event.',
        path: '/admin/collections/events/7',
        receivedAt: '2026-12-02T10:00:00.000Z',
      },
    })

    expect(sendEmail).toHaveBeenCalledOnce()
    const [mail] = sendEmail.mock.calls[0]!
    expect(mail).toMatchObject({
      to: CONTACT_EMAIL,
      replyTo: manager.email,
      subject: `[${HELP_REQUEST_SOURCE}] Need help? — Asha Patel`,
    })
    expect(mail?.text).toContain('I cannot publish my event.')
    expect(mail?.text).toContain('/admin/collections/events/7')
  })

  it('throws when the send fails, so the job retries', async () => {
    const sendEmail = vi.spyOn(payload, 'sendEmail').mockRejectedValue(new Error('Resend down'))
    onTestFinished(() => sendEmail.mockRestore())

    await expect(
      runTaskHandler(SendHelpRequest, {
        payload,
        input: {
          senderEmail: manager.email,
          message: 'Hello?',
          receivedAt: '2026-12-02T10:00:00.000Z',
        },
      }),
    ).rejects.toThrow('Resend down')
  })
})
