import type { EmailTestAdapter } from '../utils/emailTestAdapter'
import type { FixtureOverrides } from '../utils/testData'
import type { Payload, PayloadRequest } from 'payload'

import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFinished, vi } from 'vitest'

import { SUBMISSION_MACHINE } from '@/collections/UserSubmissions/machine'
import { SendSessionReminders } from '@/jobs/RegistrationNotifications/SendSessionReminders'
import { loadRegistrantContext } from '@/lib/notifications/registrantContext'
import { signUnsubscribeToken } from '@/lib/registrations/unsubscribeToken'
import { withActor } from '@/lib/stateMachine/actor'
import type { UserSubmission } from '@/payload-types'

import { runTaskHandler } from '../utils/taskRunner'
import { createData, testData } from '../utils/testData'
import { createTestEnvironmentWithEmail } from '../utils/testHelpers'

// `unsubscribeAction` reaches for the app config with `getPayload({ config })`.
// Pointed at this suite's own sanitized config, the action writes to this
// file's isolated schema instead of booting the real one.
const { configRef } = vi.hoisted(() => ({ configRef: { current: undefined as unknown } }))
vi.mock('@payload-config', () => ({ default: configRef.current }))

// A daily class at 10:00 Europe/London (09:00 UTC in BST). With the run clock pinned
// below, exactly one occurrence — 2026-07-20T09:00:00Z — falls in the (now, now+24h]
// window. The nth event starts n minutes later (`createEvent`): all are online in one
// region, and the duplicate-class rule keys them apart on start time alone.
const SCHEDULE = {
  firstDate: '2026-07-01T09:00:00.000Z',
  firstDate_tz: 'Europe/London',
  recurrenceType: 'DAILY',
  interval: 1,
} as const
const NOW = new Date('2026-07-20T00:00:00.000Z')
const MINUTE_MS = 60_000
/** The in-window occurrence of the nth event created. */
const occurrenceOf = (n: number) =>
  new Date(Date.parse('2026-07-20T09:00:00.000Z') + n * MINUTE_MS).toISOString()
const OUT_OF_WINDOW = '2026-07-25T09:00:00.000Z'

const runReminders = (payload: Payload, now: Date = NOW) =>
  runTaskHandler(SendSessionReminders, { payload, context: { now } })

describe('SendSessionReminders job', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let emailAdapter: EmailTestAdapter
  let regionId: number
  let managerId: number
  let seq = 0
  let unsubscribeAction: (typeof import('@/app/(frontend)/registrations/unsubscribe/actions'))['unsubscribeAction']

  beforeAll(async () => {
    const env = await createTestEnvironmentWithEmail()
    payload = env.payload
    cleanup = env.cleanup
    emailAdapter = env.emailAdapter

    configRef.current = payload.config
    ;({ unsubscribeAction } = await import('@/app/(frontend)/registrations/unsubscribe/actions'))

    const region = await testData.createRegion(payload, { label: 'Rem City', slug: 'rem-city' })
    regionId = region.id
    const manager = await testData.createManager(payload, { name: 'Rem Mgr' })
    managerId = manager.id
  })

  afterAll(async () => {
    await cleanup()
  })

  afterEach(() => {
    emailAdapter.clearCapturedEmails()
  })

  async function createEvent(overrides: Record<string, unknown> = {}): Promise<number> {
    seq += 1
    const event = await payload.create({
      collection: 'events',
      overrideAccess: true,
      data: createData<'events'>({
        title: `Reminder Event ${seq}`,
        languages: ['en'],
        eventType: 'online',
        onlineUrl: 'https://example.com/join',
        registrationMode: 'sahaj-atlas',
        manager: managerId,
        region: regionId,
        schedule: {
          ...SCHEDULE,
          firstDate: new Date(Date.parse(SCHEDULE.firstDate) + seq * MINUTE_MS).toISOString(),
        },
        _status: 'published',
        ...overrides,
      }),
    })
    return event.id
  }

  /**
   * A registration is a `user-submissions` row: the address is the row's own
   * `senderEmail` column, and the registrant's name is a `submissionData` pair.
   * Neither is a `users` join — `prepareUserSubmission` seeds that row *from*
   * these, so reading the join would read the derived copy.
   */
  async function createRegistration(
    eventId: number,
    email: string,
    overrides: FixtureOverrides<UserSubmission> = {},
  ): Promise<number> {
    const registration = await payload.create({
      collection: 'user-submissions',
      overrideAccess: true,
      data: createData<'user-submissions'>({
        type: 'registration',
        event: eventId,
        senderEmail: email,
        submissionData: [{ field: 'name', value: email.split('@')[0] }],
        ...overrides,
      }),
      // ⚠ **A fixture's own writer.** Only `pending` opens to a write that
      // names nobody, so a row authored in a settled state names `import` —
      // the actor for a file that decides (#1121). Setup, never a move.
      context: withActor(undefined, SUBMISSION_MACHINE, 'import'),
    })
    return registration.id
  }

  function emailsTo(recipient: string) {
    return emailAdapter.getCapturedEmails().filter((email) => email.to === recipient)
  }

  it('sends one reminder for the upcoming occurrence and re-sends nothing on a second run', async () => {
    const eventId = await createEvent()
    await createRegistration(eventId, 'series@example.com')

    await runReminders(payload)
    const first = emailsTo('series@example.com')
    expect(first).toHaveLength(1)
    expect(String(first[0].subject)).toContain('Reminder Event')
    // The unsubscribe link is present in the reminder footer.
    expect(String(first[0].html)).toContain('/registrations/unsubscribe?token=')

    // Second run within the same window: the occurrence is already logged.
    emailAdapter.clearCapturedEmails()
    await runReminders(payload)
    expect(emailsTo('series@example.com')).toHaveLength(0)
  })

  it('keeps its ledger entry when another writer rewrites the log mid-send', async () => {
    // The ledger is what stops a second run re-sending, and every writer used
    // to rebuild the whole column from a copy read before its own slow work.
    // A dropped entry here is a duplicate reminder an hour later.
    const eventId = await createEvent()
    const submissionId = await createRegistration(eventId, 'raced@example.com')

    const send = payload.sendEmail.bind(payload)
    const spy = vi.spyOn(payload, 'sendEmail').mockImplementation(async (message) => {
      await payload.update({
        collection: 'user-submissions',
        id: submissionId,
        data: {
          activityLog: [
            {
              at: NOW.toISOString(),
              type: 'other-writer',
              key: 'mid-send',
              cells: { activity: 'Written while the reminder was in flight' },
            },
          ],
        },
        overrideAccess: true,
        context: { skipWriteGuard: true },
      })
      return send(message)
    })
    onTestFinished(() => spy.mockRestore())

    await runReminders(payload)
    expect(emailsTo('raced@example.com')).toHaveLength(1)
    spy.mockRestore()

    const row = await payload.findByID({
      collection: 'user-submissions',
      id: submissionId,
      overrideAccess: true,
    })
    expect((row.activityLog as { type: string }[]).map((entry) => entry.type)).toEqual([
      'other-writer',
      'session-reminder',
    ])

    emailAdapter.clearCapturedEmails()
    await runReminders(payload)
    expect(emailsTo('raced@example.com')).toHaveLength(0)
  })

  /**
   * One event read cannot serve registrants in different languages: `title` is stored per
   * offered language, so the class is named by whichever language the read asked for.
   */
  it('names the class in each registrant’s own language', async () => {
    const eventId = await createEvent({
      languages: ['en', 'es'],
      titleTranslations: [
        { language: 'en', value: 'Quayside Sitting' },
        { language: 'es', value: 'Sesión del Muelle' },
      ],
    })
    await createRegistration(eventId, 'ingles@example.com')
    await createRegistration(eventId, 'espanol@example.com', {
      submissionData: [
        { field: 'name', value: 'Elena' },
        { field: 'locale', value: 'es' },
      ],
    })

    await runReminders(payload)

    expect(String(emailsTo('ingles@example.com')[0].subject)).toContain('Quayside Sitting')
    expect(String(emailsTo('espanol@example.com')[0].subject)).toContain('Sesión del Muelle')
  })

  it('still reminds the registrants behind one whose mail is refused', async () => {
    const eventId = await createEvent()
    await createRegistration(eventId, 'refused-first@example.com')
    await createRegistration(eventId, 'refused-second@example.com')
    const sendEmail = payload.sendEmail
    let attempts = 0
    const spy = vi.spyOn(payload, 'sendEmail').mockImplementation((message) => {
      attempts += 1
      return attempts === 1 ? Promise.reject(new Error('refused')) : sendEmail(message)
    })
    onTestFinished(() => spy.mockRestore())

    const result = await runReminders(payload)

    expect(result).toMatchObject({ failed: 1, remindersSent: 1 })
  })

  it('sends nothing for a class trashed after the sweep listed it', async () => {
    const eventId = await createEvent()
    await createRegistration(eventId, 'gone-class@example.com')
    const findByID = payload.findByID.bind(payload)
    const spy = vi.spyOn(payload, 'findByID').mockImplementation((async (
      args: Parameters<typeof payload.findByID>[0],
    ) => {
      if (args.collection === 'events' && args.id === eventId) return null
      return findByID(args)
    }) as never)
    onTestFinished(() => spy.mockRestore())

    const result = await runReminders(payload)

    expect(emailsTo('gone-class@example.com')).toHaveLength(0)
    expect(result.skipped).toBe(1)
    expect(result.failed).toBe(0)
  })

  it('populates the client’s logo for every registrant email', async () => {
    const eventId = await createEvent()
    const logo = await testData.createMediaImage(payload)
    const client = await testData.createClient(payload, managerId, { logo: logo.id })

    const context = await loadRegistrantContext({ payload, context: {} } as PayloadRequest, {
      event: eventId,
      client: client.id,
      submissionData: [],
    })

    expect(context?.client?.logo).toMatchObject({ filename: logo.filename })
  })

  it('names the class on the unsubscribe page in the registrant’s language', async () => {
    const eventId = await createEvent({
      languages: ['en', 'es'],
      titleTranslations: [
        { language: 'en', value: 'Pier Sitting' },
        { language: 'es', value: 'Sesión del Espigón' },
      ],
    })
    const submissionId = await createRegistration(eventId, 'pagina@example.com', {
      submissionData: [
        { field: 'name', value: 'Elena' },
        { field: 'locale', value: 'es' },
      ],
    })
    const { default: UnsubscribePage } =
      await import('@/app/(frontend)/registrations/unsubscribe/page')

    const page = await UnsubscribePage({
      searchParams: Promise.resolve({
        token: await signUnsubscribeToken({ submissionId }, payload.secret),
      }),
    })

    expect((page.props as { intro: string }).intro).toContain('Sesión del Espigón')
  })

  it('reminds a startingAt registrant only for that session', async () => {
    const eventId = await createEvent()
    await createRegistration(eventId, 'this-session@example.com', {
      startingAt: occurrenceOf(seq),
    })
    await createRegistration(eventId, 'other-session@example.com', { startingAt: OUT_OF_WINDOW })

    await runReminders(payload)
    expect(emailsTo('this-session@example.com')).toHaveLength(1)
    // Their session is 5 days out — not in the next 24h.
    expect(emailsTo('other-session@example.com')).toHaveLength(0)
  })

  it('does not remind an unsubscribed registration, and leaves the record intact', async () => {
    const eventId = await createEvent()
    const submissionId = await createRegistration(eventId, 'unsubbed@example.com', {
      unsubscribedAt: NOW.toISOString(),
    })

    await runReminders(payload)
    expect(emailsTo('unsubbed@example.com')).toHaveLength(0)

    // Unsubscribing stops reminders without deleting the registration.
    const still = await payload.findByID({
      collection: 'user-submissions',
      id: submissionId,
      overrideAccess: true,
    })
    expect(still.id).toBe(submissionId)
  })

  it('does not remind a spam-flagged registration', async () => {
    const eventId = await createEvent()
    await createRegistration(eventId, 'flagged@example.com', { status: 'spam' })
    // Active sibling on the same event: without it, a sweep that never reached
    // this event would satisfy the assertion below for the wrong reason.
    await createRegistration(eventId, 'unflagged@example.com')

    await runReminders(payload)
    expect(emailsTo('unflagged@example.com')).toHaveLength(1)
    expect(emailsTo('flagged@example.com')).toHaveLength(0)
  })

  it('does not remind for an unpublished event', async () => {
    const eventId = await createEvent({ _status: 'draft' })
    await createRegistration(eventId, 'draft-event@example.com')

    await runReminders(payload)
    expect(emailsTo('draft-event@example.com')).toHaveLength(0)
  })

  it('unsubscribing through the page action stops the next sweep', async () => {
    const eventId = await createEvent()
    const submissionId = await createRegistration(eventId, 'page-unsub@example.com')
    // Same event, never unsubscribed — the control that proves the sweep ran.
    await createRegistration(eventId, 'page-control@example.com')

    const formData = new FormData()
    formData.set('token', await signUnsubscribeToken({ submissionId }, payload.secret))
    const outcome = await unsubscribeAction(null, formData)
    expect(outcome.tone).toBe('success')

    const after = await payload.findByID({
      collection: 'user-submissions',
      id: submissionId,
      overrideAccess: true,
    })
    expect(after.unsubscribedAt).toBeTruthy()
    // The column is the sweep's filter and hidden in the admin; the log entry is
    // how a manager learns of it.
    expect(after.activityLog).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: 'unsubscribe',
          cells: { activity: 'Unsubscribed from reminders' },
        }),
      ]),
    )

    await runReminders(payload)
    expect(emailsTo('page-control@example.com')).toHaveLength(1)
    expect(emailsTo('page-unsub@example.com')).toHaveLength(0)
  })

  it('declares the single-run concurrency lock', () => {
    const concurrency = SendSessionReminders.concurrency as
      { key: (args: { input: unknown; queue: string }) => string; exclusive?: boolean } | undefined
    expect(concurrency?.exclusive).toBe(true)
    expect(concurrency?.key({ input: {}, queue: 'nightly' })).toBe('sendSessionReminders')
  })
})
