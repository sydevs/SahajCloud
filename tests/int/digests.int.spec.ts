import type { EmailTestAdapter } from '../utils/emailTestAdapter'
import type { FixtureOverrides } from '../utils/testData'
import type { Payload, PayloadRequest } from 'payload'

import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'

import { SUBMISSION_MACHINE } from '@/collections/UserSubmissions/machine'
import { SendDigests } from '@/jobs/Digests/SendDigests'
import { EMPTY_PAGE_RECORD } from '@/lib/clients/verification'
import { addDays } from '@/lib/eventVerification/periods'
import { withActor } from '@/lib/stateMachine/actor'
import type { UserSubmission } from '@/payload-types'
import { MAIL_DAILY_SHARES } from '@/plugins/email'

import { setLifecycleState } from '../utils/lifecycleFixtures'
import { runTaskHandler } from '../utils/taskRunner'
import { createData, testData } from '../utils/testData'
import { createTestEnvironmentWithEmail } from '../utils/testHelpers'

const SCHEDULE = {
  firstDate: '2026-07-01T09:00:00.000Z',
  firstDate_tz: 'Europe/London',
  interval: 1,
  recurrenceType: 'DAILY',
} as const

const runDigests = (payload: Payload, now?: Date) =>
  runTaskHandler(SendDigests, { context: now ? { now } : {}, payload })

/** The 1st of the month at or after `from`, for the Monthly anchor. */
function firstOfMonthOnOrAfter(from: Date): Date {
  const date = new Date(from)
  date.setUTCMonth(date.getUTCMonth() + 1, 1)
  return date
}

/**
 * The nightly digest: one email per manager per role, holding only what is due.
 *
 * ⚠ **`req.context.now` is the only clock here.** Daily, Weekly and Monthly are
 * decided from the run's own time, so every anchor case sets it rather than
 * waiting for a Monday.
 */
describe('SendDigests job', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let emailAdapter: EmailTestAdapter
  let regionId: number
  let seq = 0
  let startSlot = 0

  const systemReq = () =>
    ({
      context: { skipWriteGuard: true },
      headers: new Headers(),
      payload,
    }) as unknown as PayloadRequest

  beforeAll(async () => {
    const env = await createTestEnvironmentWithEmail()
    payload = env.payload
    cleanup = env.cleanup
    emailAdapter = env.emailAdapter
    const region = await testData.createRegion(payload, { label: 'Dig City', slug: 'dig-city' })
    regionId = region.id
  })

  afterAll(async () => cleanup())
  afterEach(() => emailAdapter.clearCapturedEmails())

  async function createManager(
    email: string,
    preferences: Record<string, { frequency: string; method?: string }>,
    type: 'admin' | 'manager' = 'manager',
  ): Promise<number> {
    const manager = await testData.createManager(payload, {
      email,
      name: `Dig ${email}`,
      notificationPreferences: Object.fromEntries(
        Object.entries(preferences).map(([key, value]) => [
          key,
          { frequency: value.frequency, method: value.method ?? 'email' },
        ]),
      ),
      type,
    })
    return manager.id
  }

  // One region, all online: the duplicate-class rule keys the fixtures apart on
  // start time alone, so each event starts a minute after the last.
  async function createEvent(managerId: null | number, title: string): Promise<number> {
    startSlot += 1
    const event = await payload.create({
      collection: 'events',
      data: createData<'events'>({
        _status: 'published',
        eventType: 'online',
        languages: ['en'],
        manager: managerId,
        onlineUrl: 'https://example.com/join',
        region: regionId,
        registrationMode: 'sahaj-atlas',
        schedule: {
          ...SCHEDULE,
          firstDate: new Date(Date.parse(SCHEDULE.firstDate) + startSlot * 60_000).toISOString(),
        },
        title,
      }),
      overrideAccess: true,
    })
    return event.id
  }

  async function register(
    eventId: number,
    name: string,
    answers: Record<string, string> = {},
    overrides: FixtureOverrides<UserSubmission> = {},
  ): Promise<void> {
    await payload.create({
      collection: 'user-submissions',
      data: createData<'user-submissions'>({
        event: eventId,
        senderEmail: `${name.toLowerCase()}-${(seq += 1)}@example.com`,
        submissionData: [
          { field: 'name', value: name },
          ...Object.entries(answers).map(([field, value]) => ({ field, value })),
        ],
        type: 'registration',
        ...overrides,
      }),
      overrideAccess: true,
      // ⚠ **A fixture's own writer.** Only `pending` opens to a write that
      // names nobody, so a row authored in a settled state names `import` —
      // the actor for a file that decides (#1121). Setup, never a move.
      context: withActor(undefined, SUBMISSION_MACHINE, 'import'),
    })
  }

  const emailsTo = (recipient: string) =>
    emailAdapter.getCapturedEmails().filter((email) => email.to === recipient)

  const watermarksOf = async (managerId: number) =>
    (await payload.findByID({ collection: 'managers', id: managerId, overrideAccess: true }))
      .digestWatermarks ?? {}

  describe('one email per manager per role', () => {
    it('sends the program email, and re-sends nothing on the next run', async () => {
      const managerId = await createManager('program@example.com', {
        event_registration: { frequency: 'Daily' },
        open_items: { frequency: 'Never' },
        statistics: { frequency: 'Never' },
      })
      const eventA = await createEvent(managerId, 'Digest Event A')
      const eventB = await createEvent(managerId, 'Digest Event B')
      await register(eventA, 'Alice', { referral: 'A friend recommended it' })
      await register(eventA, 'Bob')
      await register(eventB, 'Cara')

      emailAdapter.clearCapturedEmails()
      await runDigests(payload)
      const sent = emailsTo('program@example.com')
      expect(sent).toHaveLength(1)
      expect(String(sent[0]!.subject)).toBe('Your events: 3 new registrations')
      const html = String(sent[0]!.html)
      for (const text of ['Digest Event A', 'Digest Event B', 'Alice', 'Bob', 'Cara']) {
        expect(html).toContain(text)
      }
      expect(html).toContain('A friend recommended it')
      expect(String(sent[0]!.text)).toContain('See the full registration list (2)')
      expect(html).toContain('Open your dashboard')
      expect(html).toContain('Manage notifications')

      expect((await watermarksOf(managerId)).program?.event_registration).toBeTruthy()

      emailAdapter.clearCapturedEmails()
      await runDigests(payload)
      expect(emailsTo('program@example.com')).toHaveLength(0)
    })

    /**
     * ⚠ One manager, two roles, two emails. A single email mixing them would
     * make every section somebody else's problem.
     */
    it('sends a program and a region email to one manager who is both', async () => {
      const both = await testData.createManager(payload, {
        email: 'both@example.com',
        name: 'Both',
        notificationPreferences: {
          event_registration: { frequency: 'Never', method: '' },
          open_items: { frequency: 'Daily', method: 'email' },
          statistics: { frequency: 'Never', method: '' },
        },
        type: 'manager',
      })
      const city = await testData.createRegion(payload, { label: 'Both City', slug: 'both-city' })
      await payload.update({
        collection: 'regions',
        data: { managers: [both.id] },
        id: city.id,
        overrideAccess: true,
      })
      const own = await createEvent(both.id, 'Both own program')
      // The stage the case starts from, not a move: the ladder reaches `urgent`
      // over weeks, and the guard refuses a stage change naming no writer.
      await setLifecycleState({
        payload,
        collection: 'events',
        id: own,
        data: { verificationStage: 'urgent' },
      })
      // Another manager's listing in the region, escalated enough to reach them.
      const other = await testData.createManager(payload, { roles: [], type: 'manager' })
      const theirs = await payload.create({
        collection: 'events',
        data: createData<'events'>({
          _status: 'published',
          eventType: 'online',
          languages: ['en'],
          manager: other.id,
          onlineUrl: 'https://example.com/join',
          region: city.id,
          registrationMode: 'sahaj-atlas',
          schedule: { ...SCHEDULE, firstDate: '2026-07-02T09:00:00.000Z' },
          title: 'Their escalated program',
        }),
        overrideAccess: true,
      })
      await setLifecycleState({
        payload,
        collection: 'events',
        id: theirs.id,
        data: { verificationStage: 'escalated' },
      })

      emailAdapter.clearCapturedEmails()
      await runDigests(payload)
      const sent = emailsTo('both@example.com')
      expect(sent.map((email) => String(email.subject)).sort()).toEqual([
        'Your events: 1 open item',
        'Your regions: 1 open item',
      ])

      /** A region email leaves out the manager's own listings. */
      const region = sent.find((email) => String(email.subject).startsWith('Your regions'))!
      expect(String(region.html)).toContain('Their escalated program')
      expect(String(region.html)).not.toContain('Both own program')
      const program = sent.find((email) => String(email.subject).startsWith('Your events'))!
      expect(String(program.html)).toContain('Both own program')

      const marks = await watermarksOf(both.id)
      expect(marks.program?.open_items).toBeTruthy()
      expect(marks.region?.open_items).toBeTruthy()

      // A retry, or a second manual run, the same day sends neither again.
      emailAdapter.clearCapturedEmails()
      await runDigests(payload)
      expect(emailsTo('both@example.com')).toHaveLength(0)
    })
  })

  describe('statistics', () => {
    /** Statistics arrive on the 1st, named for the month, and a quiet month still arrives as zero. */
    it('shows a quiet month as zero', async () => {
      const managerId = await createManager('monthly@example.com', {
        event_registration: { frequency: 'Never', method: '' },
        open_items: { frequency: 'Never', method: '' },
        statistics: { frequency: 'Monthly' },
      })
      await createEvent(managerId, 'Monthly Stats Event')

      const first = firstOfMonthOnOrAfter(new Date())
      emailAdapter.clearCapturedEmails()
      await runDigests(payload, first)
      const sent = emailsTo('monthly@example.com')
      expect(sent).toHaveLength(1)
      const month = first.toLocaleString('en-GB', { month: 'long', timeZone: 'UTC' })
      expect(String(sent[0]!.subject)).toBe(`Your events: ${month} statistics`)
      const html = String(sent[0]!.html)
      expect(html).toContain('Statistics')
      expect(html).toContain('Registrations')
      // Nobody signed up, which is a zero rather than a missing section.
      expect(html).toContain('>0<')
    })
  })

  describe('what a section carries', () => {
    it('sends no empty email, and still advances the watermark', async () => {
      const managerId = await createManager('empty@example.com', {
        event_registration: { frequency: 'Daily' },
        open_items: { frequency: 'Never', method: '' },
        statistics: { frequency: 'Never', method: '' },
      })
      await createEvent(managerId, 'Empty Event')

      emailAdapter.clearCapturedEmails()
      await runDigests(payload)
      expect(emailsTo('empty@example.com')).toHaveLength(0)
      // ⚠ The mark still moves: otherwise the first email after a quiet spell
      // would carry everything since the last send.
      expect((await watermarksOf(managerId)).program?.event_registration).toBeTruthy()
    })

    it('includes a registrant who opted out of their own reminders', async () => {
      // `unsubscribedAt` covers registrant reminders only; the manager's digest
      // is their own preference's business.
      const managerId = await createManager('unsub@example.com', {
        event_registration: { frequency: 'Daily' },
        open_items: { frequency: 'Never', method: '' },
        statistics: { frequency: 'Never', method: '' },
      })
      const eventId = await createEvent(managerId, 'Unsub Event')
      await register(eventId, 'Grace', {}, { unsubscribedAt: new Date().toISOString() })

      emailAdapter.clearCapturedEmails()
      await runDigests(payload)
      const sent = emailsTo('unsub@example.com')
      expect(sent).toHaveLength(1)
      expect(String(sent[0]!.html)).toContain('Grace')
    })

    it('reaches admins with the refused sign-ups the next morning', async () => {
      const adminId = await createManager(
        'refusals@example.com',
        {
          new_proposals: { frequency: 'Never', method: '' },
          open_items: { frequency: 'Never', method: '' },
          refused_signups: { frequency: 'Daily' },
          statistics: { frequency: 'Never', method: '' },
        },
        'admin',
      )
      // A listing needs a manager at `verified`, and whose it is does not
      // matter here — the refused sign-up is what the admin's list holds.
      const host = await testData.createManager(payload, { roles: [], type: 'manager' })
      const eventId = await createEvent(host.id, 'Refused Event')
      await payload.create({
        collection: 'user-submissions',
        data: {
          event: eventId,
          senderEmail: 'spammer@example.com',
          status: 'spam',
          submissionData: [{ field: 'name', value: 'Jude Spam' }],
          type: 'registration',
        } as never,
        overrideAccess: true,
        req: systemReq(),
        // A refusal the screening job would have written, authored instead.
        context: withActor(undefined, SUBMISSION_MACHINE, 'import'),
      })

      emailAdapter.clearCapturedEmails()
      await runDigests(payload)
      const sent = emailsTo('refusals@example.com')
      expect(sent).toHaveLength(1)
      expect(String(sent[0]!.subject)).toMatch(/^Sahaj Atlas: /)
      expect(String(sent[0]!.html)).toContain('Jude Spam')
      expect(String(sent[0]!.text)).toMatch(
        /\d+ sign-ups? filed as spam in the last 7 days View http/,
      )
      expect((await watermarksOf(adminId)).admin?.refused_signups).toBeTruthy()
    })

    it('closes an admin digest with the sends that failed', async () => {
      await createManager(
        'undelivered-admin@example.com',
        {
          new_proposals: { frequency: 'Never', method: '' },
          open_items: { frequency: 'Daily' },
          refused_signups: { frequency: 'Never', method: '' },
          statistics: { frequency: 'Never', method: '' },
        },
        'admin',
      )
      const row = await payload.create({
        collection: 'user-submissions',
        data: {
          senderEmail: 'undelivered@example.com',
          submissionData: [{ field: 'name', value: 'Undelivered Registrant' }],
          type: 'registration',
        } as never,
        overrideAccess: true,
        req: systemReq(),
      })
      // `failed` is the decision going fine and the send not, which no writer
      // reaches from here — the delivery job does, after a send that threw.
      await setLifecycleState({
        payload,
        collection: 'user-submissions',
        id: row.id,
        data: { status: 'failed' },
      })

      emailAdapter.clearCapturedEmails()
      await runDigests(payload)

      const sent = emailsTo('undelivered-admin@example.com')
      expect(sent).toHaveLength(1)
      // The row itself, and ⚠ the closing count beside it — a count with a
      // link, because the list above already carries each row.
      expect(String(sent[0]!.html)).toContain('Undelivered Registrant')
      expect(String(sent[0]!.text)).toMatch(
        /\d+ messages? could not be delivered and can be sent again View http/,
      )
    })
  })

  /**
   * A missing map and a failing SEO check send no mail of their own (#1055):
   * each is an open item, read by the service's own managers
   * and by an admin in their list.
   */
  describe('a service with a problem on its site', () => {
    it("reaches the service's managers and the admins, at the open-items pace", async () => {
      const managerId = await createManager('websites@example.com', {
        open_items: { frequency: 'Weekly' },
      })
      await createManager(
        'websites-admin@example.com',
        {
          new_proposals: { frequency: 'Never', method: '' },
          open_items: { frequency: 'Weekly' },
          refused_signups: { frequency: 'Never', method: '' },
          statistics: { frequency: 'Never', method: '' },
        },
        'admin',
      )
      const client = await testData.createClient(payload, managerId, {
        label: 'Essonne Digest Site',
        roles: ['sahaj-atlas-client'],
        site: { domain: 'essonne-digest.example', page: '/carte', track: 'custom' },
        systemMeta: {
          pages: {
            'https://essonne-digest.example/carte': {
              ...EMPTY_PAGE_RECORD,
              verified: {
                at: '2026-11-08T07:00:00.000Z',
                domain: 'essonne-digest.example',
                mount: '/carte',
                widgetVersion: 2,
              },
              seo: {
                at: '2026-11-08T07:00:00.000Z',
                results: [
                  {
                    check: 'title',
                    detail: 'expected “Classes”, found “Home”',
                    route: '/',
                    status: 'fail',
                  },
                  { check: 'canonical', route: '/', status: 'pass' },
                ],
              },
            },
          },
        },
      })

      // Its map gone three nights running, after which the region was released.
      const missing = await testData.createClient(payload, managerId, {
        label: 'Missing Digest Site',
        roles: ['sahaj-atlas-client'],
        site: { domain: 'missing-digest.example', page: '/carte', track: 'custom' },
        systemMeta: {
          pages: {
            'https://missing-digest.example/carte': {
              ...EMPTY_PAGE_RECORD,
              attempts: [
                { at: '2026-11-08T03:00:00.000Z', reason: 'marker-absent', status: 'failed' },
              ],
              failureCount: 3,
              releasedAt: '2026-11-08T03:00:00.000Z',
            },
          },
        },
      })

      // Confirmed, in a box too small to browse in.
      await testData.createClient(payload, managerId, {
        label: 'Narrow Digest Site',
        roles: ['sahaj-atlas-client'],
        site: { domain: 'narrow-digest.example', page: '/carte', track: 'custom' },
        systemMeta: {
          pages: {
            'https://narrow-digest.example/carte': {
              ...EMPTY_PAGE_RECORD,
              verified: {
                at: '2026-11-08T07:00:00.000Z',
                domain: 'narrow-digest.example',
                mount: '/carte',
                tooSmall: { height: 640, width: 220 },
                widgetVersion: 3,
              },
            },
          },
        },
      })

      // Never confirmed and never missed: the admin's to follow up, and not the service's.
      await testData.createClient(payload, managerId, {
        label: 'Uninstalled Digest Site',
        roles: ['sahaj-atlas-client'],
        site: { domain: 'uninstalled-digest.example', page: '/carte', track: 'custom' },
      })
      await testData.createClient(payload, managerId, {
        label: 'Reported Digest Site',
        roles: ['sahaj-atlas-client'],
        site: { domain: 'reported-digest.example', page: '/carte', track: 'custom' },
        systemMeta: {
          embedMetadata: {
            'https://reported-digest.example/carte': {
              lastSeen: '2026-11-08T07:00:00.000Z',
              mode: 'inline',
              paramPersisted: true,
              routing: 'query',
              topLevel: true,
              urlWritable: true,
            },
          },
        },
      })

      // A Monday, for the Weekly anchor.
      emailAdapter.clearCapturedEmails()
      await runDigests(payload, new Date('2026-11-09T07:00:00.000Z'))

      const sent = emailsTo('websites@example.com')
      expect(sent).toHaveLength(1)
      expect(String(sent[0]!.subject)).toBe('Your websites and apps: 3 open items')
      const html = String(sent[0]!.html)
      expect(html).toContain('Essonne Digest Site')
      expect(html).toContain('Search problem')
      expect(html).toContain('so that Google can read your map')
      expect(html).not.toContain('Classes')
      expect(html).toContain(`/admin/collections/clients/${client.id}/install`)
      // The missing map first: visitors see nothing at all.
      expect(html.indexOf('Missing Digest Site')).toBeLessThan(html.indexOf('Essonne Digest Site'))
      expect(html).toContain('Map not found')
      expect(html).toContain('href="https://missing-digest.example/carte"')
      expect(html).toContain('we cannot send people from Google to your website')
      expect(html).toContain(`/admin/collections/clients/${missing.id}/install`)
      // The sentence says the size and links the page, so the column beside it does not.
      expect(html).toContain('href="https://narrow-digest.example/carte"')
      expect(html.split('220×640')).toHaveLength(2)
      expect((await watermarksOf(managerId)).service?.open_items).toBeTruthy()

      const admin = emailsTo('websites-admin@example.com')
      expect(admin).toHaveLength(1)
      const adminHtml = String(admin[0]!.html)
      expect(adminHtml).toContain('Essonne Digest Site')
      expect(adminHtml).toContain('Search problem')
      expect(adminHtml).toContain('Uninstalled Digest Site')
      expect(adminHtml).toContain('Atlas not detected yet')
      expect(adminHtml).toContain('Reported Digest Site')
      expect(adminHtml).toContain('Atlas detected, not yet confirmed')
      expect(html).not.toContain('Uninstalled Digest Site')
    })

    it('asks the managers of an app nobody opened for two months', async () => {
      const managerId = await createManager('apps@example.com', {
        open_items: { frequency: 'Weekly' },
      })
      const app = await testData.createClient(payload, managerId, {
        type: 'app',
        label: 'Quiet Digest App',
        roles: ['sahaj-atlas-client'],
        systemMeta: {
          embedMetadata: {
            [new URL('/', process.env.SAHAJATLAS_URL).href]: {
              mode: 'inline',
              topLevel: true,
              urlWritable: true,
              paramPersisted: true,
              routing: 'path',
              lastSeen: '2026-08-01T07:00:00.000Z',
            },
          },
        },
      })
      // Never opened: the admin's to follow up, as a website never installed is.
      await testData.createClient(payload, managerId, {
        type: 'app',
        label: 'Unopened Digest App',
        roles: ['sahaj-atlas-client'],
      })

      emailAdapter.clearCapturedEmails()
      await runDigests(payload, new Date('2026-11-16T07:00:00.000Z'))

      const sent = emailsTo('apps@example.com')
      expect(sent).toHaveLength(1)
      expect(String(sent[0]!.subject)).toBe('Your websites and apps: 1 open item')
      const html = String(sent[0]!.html)
      expect(html).toContain('Quiet Digest App')
      expect(html).toContain(`/admin/collections/clients/${app.id}/install`)
      expect(html).not.toContain('Unopened Digest App')
    })
  })

  describe('exactly once', () => {
    /**
     * ⚠ **A manager who could rewind their own marks could have the day's
     * email, and every item since the mark, sent again.** Payload strips a field its
     * `access.update` refuses rather than erroring, so the PATCH succeeds with
     * the column unchanged — which is the behaviour to assert, not a 403.
     */
    it('refuses a manager writing their own watermarks', async () => {
      const managerId = await createManager('rewind@example.com', {
        open_items: { frequency: 'Never', method: '' },
      })
      await payload.db.updateOne({
        collection: 'managers',
        data: { digestWatermarks: { program: { open_items: '2026-11-01T00:00:00.000Z' } } },
        id: managerId,
        req: undefined,
      })
      const self = await testData.authUser(payload, { id: managerId })

      await payload.update({
        collection: 'managers',
        data: { digestWatermarks: { program: { open_items: '2020-01-01T00:00:00.000Z' } } },
        id: managerId,
        overrideAccess: false,
        user: { ...self, collection: 'managers' },
      })

      expect((await watermarksOf(managerId)).program?.open_items).toBe('2026-11-01T00:00:00.000Z')
    })
  })

  /**
   * On 2027-01-01 every monthly digest went out at once, spent the mail
   * provider's daily quota and blocked sign-in links until midnight.
   *
   * ⚠ Last in the file: its admins would read every other case's rows. A month
   * ahead of every other run here, so nothing is already marked as sent.
   */
  describe('the daily budget', () => {
    const first = firstOfMonthOnOrAfter(firstOfMonthOnOrAfter(new Date()))
    const nextDay = addDays(first, 1)
    const monthlyOnly = {
      event_registration: { frequency: 'Never', method: '' },
      new_proposals: { frequency: 'Never', method: '' },
      open_items: { frequency: 'Never', method: '' },
      refused_signups: { frequency: 'Never', method: '' },
      statistics: { frequency: 'Monthly' },
    }
    const capturedFor = (prefix: string) =>
      emailAdapter.getCapturedEmails().filter((email) => String(email.to).startsWith(prefix))

    it('stops at a spent quota, and sends the rest the next morning', async () => {
      await createManager('quota-a@example.com', monthlyOnly, 'admin')
      await createManager('quota-b@example.com', monthlyOnly, 'admin')
      const send = vi
        .spyOn(payload, 'sendEmail')
        .mockRejectedValueOnce(new Error('Error sending email: 429 daily_quota_exceeded - Spent.'))
      onTestFinished(() => send.mockRestore())

      const output = await runDigests(payload, first)
      expect(output).toMatchObject({ failed: 1, sent: 0 })
      expect(output.held).toBeGreaterThan(0)
      expect(send).toHaveBeenCalledTimes(1)

      await runDigests(payload, nextDay)
      expect(capturedFor('quota-')).toHaveLength(2)
    })

    it('sends sign-ups first, holds the month’s digests past the budget, then catches up', async () => {
      // Oldest, and the run reads newest first: queued with the month's digests, this
      // sign-up would be reached only after the budget was gone.
      const managerId = await createManager('news@example.com', {
        ...monthlyOnly,
        event_registration: { frequency: 'Daily' },
      })
      const month = firstOfMonthOnOrAfter(nextDay)
      await register(
        await createEvent(managerId, 'News Event'),
        'Nora',
        {},
        { createdAt: new Date(month.getTime() - 60_000).toISOString() },
      )
      for (let index = 0; index < MAIL_DAILY_SHARES.digests; index += 1) {
        await createManager(`held-${index}@example.com`, monthlyOnly, 'admin')
      }

      emailAdapter.clearCapturedEmails()
      const output = await runDigests(payload, month)
      expect(output).toMatchObject({ failed: 0, sent: MAIL_DAILY_SHARES.digests })
      expect(output.held).toBeGreaterThan(0)
      // One email, with the month's statistics in it rather than in a second.
      const news = emailsTo('news@example.com')
      expect(news).toHaveLength(1)
      expect(String(news[0]!.subject)).toMatch(/statistics · 1 new registration$/)
      const firstDay = capturedFor('held-').length
      expect(firstDay).toBeLessThan(MAIL_DAILY_SHARES.digests)

      await runDigests(payload, addDays(month, 1))
      const recipients = capturedFor('held-').map((email) => String(email.to))
      expect(recipients).toHaveLength(MAIL_DAILY_SHARES.digests)
      expect(new Set(recipients).size).toBe(MAIL_DAILY_SHARES.digests)
      expect(emailsTo('news@example.com')).toHaveLength(1)
    })
  })
})
