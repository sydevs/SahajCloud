/**
 * A permanent bounce of a responsibility email (`recordEmailBounce`): the
 * address is flagged, and someone who can correct it is told — the nearest
 * region manager for Atlas work, the assigner for a page, support when nobody
 * nearer can be (owner decision, 2026-12-04).
 *
 * The webhook's own signature and event filtering are unit-tested
 * (`resend-webhook.spec.ts`); this is the half that needs the database.
 */
import type { EmailTestAdapter } from '../utils/emailTestAdapter'
import type { Payload } from 'payload'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { CONTACT_EMAIL } from '@/lib/contact'
import type { Manager } from '@/payload-types'
import { responsibilityTags } from '@/plugins/email'
import { recordEmailBounce } from '@/plugins/email/emailBounce'
import type { Bounce } from '@/plugins/email/resendWebhook'

import { testData } from '../utils/testData'
import { createTestEnvironmentWithEmail } from '../utils/testHelpers'

describe('recordEmailBounce', () => {
  let payload: Payload
  let emailAdapter: EmailTestAdapter
  let cleanup: () => Promise<void>
  let assigner: Manager
  let regionManager: Manager

  /** The bounce Resend reports for a responsibility email naming `documents`. */
  const bounceOf = (
    manager: Manager,
    documents: { collection: string; ids: number[] }[],
    at = new Date(),
  ): Bounce => ({
    type: 'email.bounced',
    created_at: at.toISOString(),
    data: {
      bounce: { message: 'mailbox unknown', subType: 'General', type: 'Permanent' },
      created_at: at.toISOString(),
      email_id: `em_${manager.id}`,
      from: 'contact@sydevelopers.com',
      message_id: `msg_${manager.id}`,
      subject: 'Your Sahaja Yoga classes',
      // Resend hands tags back keyed by name.
      tags: Object.fromEntries(
        responsibilityTags({
          assigner: assigner.id,
          documents,
          manager: manager.id,
          project: 'sahaj-atlas',
        }).map((tag) => [tag.name, tag.value]),
      ),
      to: [manager.email],
    },
  })

  const bouncedAt = async (id: number) =>
    (await payload.findByID({ collection: 'managers', id, depth: 0 })).emailBouncedAt

  const mailTo = (email: string) =>
    emailAdapter.getCapturedEmails().filter((sent) => JSON.stringify(sent.to).includes(email))

  beforeAll(async () => {
    const env = await createTestEnvironmentWithEmail()
    payload = env.payload
    emailAdapter = env.emailAdapter
    cleanup = env.cleanup
    assigner = await testData.createManager(payload, { name: 'Anna Assigner', type: 'manager' })
    regionManager = await testData.createManager(payload, {
      name: 'Rohan Region',
      type: 'manager',
    })
  })

  beforeEach(() => {
    emailAdapter.clearCapturedEmails()
  })

  afterAll(async () => {
    await cleanup()
  })

  it('flags the address, and tells the nearest region manager about a class', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bea Bounced' })
    const region = await testData.createRegion(payload, { managers: [regionManager.id] })
    const event = await testData.createEvent(payload, { manager: bounced.id, region: region.id })

    await recordEmailBounce({
      bounce: bounceOf(bounced, [{ collection: 'events', ids: [event.id] }]),
      payload,
    })

    expect(await bouncedAt(bounced.id)).toBeTruthy()
    const [notice] = mailTo(regionManager.email)
    expect(notice?.subject).toContain('Bea Bounced')
    expect(notice?.html).toContain(event.title)
    expect(notice?.html).toContain(region.name)
    // Nobody else hears of it: the assigner is told only about We Meditate work.
    expect(mailTo(assigner.email)).toHaveLength(0)
  })

  it('tells whoever assigned a page, and support about a class nobody above can take', async () => {
    const bounced = await testData.createManager(payload, { name: 'Ben Bounced' })
    const page = await testData.createPage(payload, { managers: [bounced.id] })
    const orphanRegion = await testData.createRegion(payload)
    const event = await testData.createEvent(payload, {
      manager: bounced.id,
      region: orphanRegion.id,
    })

    await recordEmailBounce({
      bounce: bounceOf(bounced, [
        { collection: 'pages', ids: [page.id] },
        { collection: 'events', ids: [event.id] },
      ]),
      payload,
    })

    const [toAssigner] = mailTo(assigner.email)
    expect(toAssigner?.html).toContain(page.title)
    expect(toAssigner?.html).not.toContain(event.title)
    const [toSupport] = mailTo(CONTACT_EMAIL)
    expect(toSupport?.html).toContain(event.title)
    // Support can correct the address itself, so it gets the account too.
    expect(toSupport?.html).toContain(`/admin/collections/managers/${bounced.id}`)
  })

  it('announces a bounce once, however often Resend delivers it', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bo Bounced' })
    const page = await testData.createPage(payload, { managers: [bounced.id] })
    const bounce = bounceOf(bounced, [{ collection: 'pages', ids: [page.id] }])

    await recordEmailBounce({ bounce, payload })
    await recordEmailBounce({ bounce, payload })

    expect(mailTo(assigner.email)).toHaveLength(1)
  })

  it('announces a second email bouncing from an address flagged minutes before', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bri Bounced' })
    const page = await testData.createPage(payload, { managers: [bounced.id] })
    const first = new Date()
    const documents = [{ collection: 'pages', ids: [page.id] }]

    await recordEmailBounce({ bounce: bounceOf(bounced, documents, first), payload })
    await recordEmailBounce({
      bounce: bounceOf(bounced, documents, new Date(first.getTime() + 60_000)),
      payload,
    })

    expect(mailTo(assigner.email)).toHaveLength(2)
  })

  it('flags an address another email bounced from, and tells nobody', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bill Bounced' })

    const bounce = bounceOf(bounced, [])
    await recordEmailBounce({
      bounce: {
        ...bounce,
        // Resend may report the address in another case than we stored it.
        data: { ...bounce.data, tags: undefined, to: [bounced.email.toUpperCase()] },
      },
      payload,
    })

    expect(await bouncedAt(bounced.id)).toBeTruthy()
    expect(emailAdapter.getCapturedEmails()).toHaveLength(0)
  })
})
