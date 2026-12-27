/**
 * A permanent bounce of an email to a manager (`recordEmailBounce`): the
 * address is flagged, and someone who can correct it is told — the nearest
 * region manager for Atlas work, support for a page or when nobody nearer can
 * be (owner decisions, 2026-12-04 and 2026-12-07).
 *
 * The webhook's own signature and event filtering are unit-tested
 * (`resend-webhook.spec.ts`); this is the half that needs the database.
 */
import type { EmailTestAdapter } from '../utils/emailTestAdapter'
import type { Payload } from 'payload'
import type { EmailBouncedEvent } from 'resend'

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { CONTACT_EMAIL } from '@/lib/contact'
import type { Manager } from '@/payload-types'
import { recordEmailBounce } from '@/plugins/email/emailBounce'

import { testData } from '../utils/testData'
import { createTestEnvironmentWithEmail } from '../utils/testHelpers'

describe('recordEmailBounce', () => {
  let payload: Payload
  let emailAdapter: EmailTestAdapter
  let cleanup: () => Promise<void>
  let regionManager: Manager

  /** The bounce Resend reports for a responsibility email to `manager`. */
  const bounceOf = (manager: Manager, at = new Date()): EmailBouncedEvent => ({
    type: 'email.bounced',
    created_at: at.toISOString(),
    data: {
      bounce: { message: 'mailbox unknown', subType: 'General', type: 'Permanent' },
      created_at: at.toISOString(),
      email_id: `em_${manager.id}`,
      from: 'contact@sydevelopers.com',
      message_id: `msg_${manager.id}`,
      subject: 'Your Sahaja Yoga classes',
      to: [manager.email],
    },
  })

  const bouncedAt = async (id: number) =>
    (await payload.findByID({ collection: 'managers', id, depth: 0 })).emailBouncedAt

  const mailTo = (email: string) =>
    emailAdapter.getCapturedEmails().filter((sent) => JSON.stringify(sent.to).includes(email))

  /** Both stamps are locked fields, so only the adapter writes them. */
  const stamp = (id: number, data: { emailBouncedAt?: string; lastLoginAt?: string }) =>
    payload.db.updateOne({ collection: 'managers', id, data, returning: false })

  beforeAll(async () => {
    const env = await createTestEnvironmentWithEmail()
    payload = env.payload
    emailAdapter = env.emailAdapter
    cleanup = env.cleanup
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
      bounce: bounceOf(bounced),
      payload,
    })

    expect(await bouncedAt(bounced.id)).toBeTruthy()
    const [notice] = mailTo(regionManager.email)
    expect(notice?.subject).toContain('Bea Bounced')
    expect(notice?.html).toContain(event.title)
    expect(notice?.html).toContain(region.label)
    // Nobody else hears of it: support is told only what no region manager can take.
    expect(mailTo(CONTACT_EMAIL)).toHaveLength(0)
  })

  it('tells support about a page, and a class nobody above can take, in one notice', async () => {
    const bounced = await testData.createManager(payload, { name: 'Ben Bounced' })
    const page = await testData.createPage(payload, { managers: [bounced.id] })
    const orphanRegion = await testData.createRegion(payload)
    const event = await testData.createEvent(payload, {
      manager: bounced.id,
      region: orphanRegion.id,
    })

    await recordEmailBounce({ bounce: bounceOf(bounced), payload })

    const notices = mailTo(CONTACT_EMAIL)
    expect(notices).toHaveLength(1)
    expect(notices[0]?.html).toContain(page.title)
    expect(notices[0]?.html).toContain(event.title)
    // Support can correct the address itself, so it gets the account too.
    expect(notices[0]?.html).toContain(`/admin/collections/managers/${bounced.id}`)
  })

  it('tells support when the nearest region manager is bounced too', async () => {
    const above = await testData.createManager(payload, { name: 'Dia Dead' })
    const bounced = await testData.createManager(payload, { name: 'Bix Bounced' })
    const region = await testData.createRegion(payload, { managers: [above.id] })
    const event = await testData.createEvent(payload, { manager: bounced.id, region: region.id })
    await recordEmailBounce({ bounce: bounceOf(above), payload })
    emailAdapter.clearCapturedEmails()

    await recordEmailBounce({ bounce: bounceOf(bounced), payload })

    expect(mailTo(above.email)).toHaveLength(0)
    const notices = mailTo(CONTACT_EMAIL)
    expect(notices).toHaveLength(1)
    expect(notices[0]?.html).toContain(event.title)
  })

  it('names a website the manager looks after, but not an app key', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bram Bounced' })
    const site = await testData.createClient(payload, bounced.id, {
      label: 'Atlas site',
      roles: ['sahaj-atlas-client'],
    })
    const appKey = await testData.createClient(payload, bounced.id, {
      label: 'App key',
      roles: ['wemeditate-app-client'],
    })

    await recordEmailBounce({ bounce: bounceOf(bounced), payload })

    // `managedClients` counts Atlas services alone, so the responsibility email
    // and this notice name the same documents.
    const [notice] = mailTo(CONTACT_EMAIL)
    expect(notice?.html).toContain(site.label)
    expect(notice?.html).not.toContain(appKey.label)
  })

  it('announces an address once, however often Resend delivers or it bounces', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bo Bounced' })
    await testData.createPage(payload, { managers: [bounced.id] })
    const first = new Date()
    const bounce = bounceOf(bounced, first)

    await recordEmailBounce({ bounce, payload })
    await recordEmailBounce({ bounce, payload })
    await recordEmailBounce({
      bounce: bounceOf(bounced, new Date(first.getTime() + 60_000)),
      payload,
    })

    expect(mailTo(CONTACT_EMAIL)).toHaveLength(1)
  })

  /** Fail the nth `payload.sendEmail` of a run, and let the others through. */
  const failSendNumber = (n: number) => {
    const send = payload.sendEmail.bind(payload)
    let call = 0
    return vi.spyOn(payload, 'sendEmail').mockImplementation(async (message) => {
      call += 1
      if (call === n) throw new Error('Resend refused the address')
      return send(message)
    })
  }

  it('keeps the claim when one notice of two fails to send', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bart Bounced' })
    const region = await testData.createRegion(payload, { managers: [regionManager.id] })
    await testData.createEvent(payload, { manager: bounced.id, region: region.id })
    await testData.createPage(payload, { managers: [bounced.id] })
    const spy = failSendNumber(1)

    try {
      await recordEmailBounce({ bounce: bounceOf(bounced), payload })
    } finally {
      spy.mockRestore()
    }

    // Resend retries a 500, and the retry must not announce again to the one
    // recipient this attempt did reach.
    expect(await bouncedAt(bounced.id)).toBeTruthy()
    expect(emailAdapter.getCapturedEmails()).toHaveLength(1)
  })

  it('gives the claim back when no notice is sent at all', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bess Bounced' })
    await testData.createPage(payload, { managers: [bounced.id] })
    const spy = failSendNumber(1)

    await expect(recordEmailBounce({ bounce: bounceOf(bounced), payload })).rejects.toThrow()
    spy.mockRestore()

    expect(await bouncedAt(bounced.id)).toBeFalsy()
  })

  it('announces a second bounce once a sign-in has retired the first', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bay Bounced' })
    await testData.createPage(payload, { managers: [bounced.id] })
    const first = new Date()
    await recordEmailBounce({ bounce: bounceOf(bounced, first), payload })
    // Only a link delivered to the address signs anyone in, so the address took
    // mail again and the next bounce is news.
    await stamp(bounced.id, { lastLoginAt: new Date(first.getTime() + 60_000).toISOString() })
    emailAdapter.clearCapturedEmails()

    const second = new Date(first.getTime() + 120_000)
    await recordEmailBounce({ bounce: bounceOf(bounced, second), payload })

    expect(mailTo(CONTACT_EMAIL)).toHaveLength(1)
    expect(await bouncedAt(bounced.id)).toBe(second.toISOString())
  })

  it('does not re-announce one event redelivered after a sign-in', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bly Bounced' })
    await testData.createPage(payload, { managers: [bounced.id] })
    const first = new Date()
    const bounce = bounceOf(bounced, first)
    await recordEmailBounce({ bounce, payload })
    await stamp(bounced.id, { lastLoginAt: new Date(first.getTime() + 60_000).toISOString() })
    emailAdapter.clearCapturedEmails()

    await recordEmailBounce({ bounce, payload })

    expect(mailTo(CONTACT_EMAIL)).toHaveLength(0)
  })

  it('tells a region manager who has signed in since their own bounce', async () => {
    const above = await testData.createManager(payload, { name: 'Ash Above' })
    const bounced = await testData.createManager(payload, { name: 'Bud Bounced' })
    const region = await testData.createRegion(payload, { managers: [above.id] })
    const event = await testData.createEvent(payload, { manager: bounced.id, region: region.id })
    const old = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    await stamp(above.id, {
      emailBouncedAt: old.toISOString(),
      lastLoginAt: new Date(old.getTime() + 60_000).toISOString(),
    })

    await recordEmailBounce({ bounce: bounceOf(bounced), payload })

    const notices = mailTo(above.email)
    expect(notices).toHaveLength(1)
    expect(notices[0]?.html).toContain(event.title)
    expect(mailTo(CONTACT_EMAIL)).toHaveLength(0)
  })

  it('matches the address whatever case Resend reports it in', async () => {
    const bounced = await testData.createManager(payload, { name: 'Bill Bounced' })
    const bounce = bounceOf(bounced)

    await recordEmailBounce({
      bounce: { ...bounce, data: { ...bounce.data, to: [bounced.email.toUpperCase()] } },
      payload,
    })

    expect(await bouncedAt(bounced.id)).toBeTruthy()
  })
})
