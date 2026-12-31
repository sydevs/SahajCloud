import { beforeEach, describe, expect, it, vi } from 'vitest'

const sentry = vi.hoisted(() => ({ captureMessage: vi.fn() }))

vi.mock('@sentry/nextjs', () => ({ captureMessage: sentry.captureMessage }))

// `railwayEnvironmentName` too: this factory replaces the whole module, and the
// review link reaches it through `getServerUrl()`. Left out, delivery fails with
// a mock error and the sender never runs. Off-Railway, to match the name above.
vi.mock('@/lib/env/deploymentEnvironment', () => ({
  deploymentEnvironment: () => 'test',
  railwayEnvironmentName: () => undefined,
}))

import { SUBMISSION_TYPES } from '@/collections/UserSubmissions/fields'
import { OPEN_REVIEW_STATUSES } from '@/collections/UserSubmissions/statuses'
import { DELIVERERS } from '@/jobs/DeliverSubmissions/deliverers'
import { REGISTRATION_UPDATE_LOG_TYPE } from '@/lib/registrations/activityLog'
import type { UserSubmission } from '@/payload-types'

import { stubEmailPayload } from '../utils/sendEmailStub'
import { capturedFrom } from '../utils/sentryCapture'

beforeEach(() => {
  vi.clearAllMocks()
})

/**
 * `SUBMISSION_TYPES` generates the `UserSubmission['type']` union that
 * `DeliveryRegistry` keys on, so between adding an option there and running
 * `pnpm generate:types` a missing deliverer still compiles and
 * `DELIVERERS[submission.type]` is `undefined` in a job with no caller watching.
 */
describe('DELIVERERS', () => {
  // `toEqual` holds both directions: an extra key — a deliverer for a type the
  // collection no longer offers — satisfies the `Record` just as happily.
  it('has exactly one deliverer per submission type', () => {
    expect(Object.keys(DELIVERERS).sort()).toEqual([...SUBMISSION_TYPES].sort())
  })

  it('maps every type to a callable', () => {
    for (const type of SUBMISSION_TYPES) {
      expect(typeof DELIVERERS[type].deliver, `${type} should have a deliverer`).toBe('function')
    }
  })
})

/**
 * ⚠ **A proposal's delivery only emails a reviewer**, so that row stays
 * `pending` for them to decide on. Settling it `accepted` hid the review buttons
 * on every proposal whose notification sent, and since #909 put the accept on
 * that same transition it would create the event nobody approved.
 */
describe('deliveredStatus', () => {
  // Pinned against `OPEN_REVIEW_STATUSES`, not the literal `pending`: the day
  // that set changes, this reads the new answer instead of the old one.
  it('leaves a delivered proposal open for review', () => {
    expect(OPEN_REVIEW_STATUSES).toContain(DELIVERERS.proposal.deliveredStatus)
  })

  it.each(['contact', 'subscribe', 'registration'] as const)(
    'settles a delivered %s row',
    (type) => {
      expect(DELIVERERS[type].deliveredStatus).toBe('accepted')
    },
  )
})

/**
 * ⚠ **The notice goes to the event's manager, at their own `event_registration`
 * pace**, so the fixture manager carries that preference at `Immediate` — the key
 * and the option are declared by `NOTIFICATION_TYPES` in `src/lib/notifications/preferences.ts`.
 *
 * The registrant's confirmation goes out first, so the manager's notice is last.
 */
describe('deliverRegistration', () => {
  const MANAGER = {
    id: 9,
    name: 'Rosa Events',
    email: 'events-team@example.org',
    notificationPreferences: { event_registration: { frequency: 'Immediate', method: 'email' } },
  }

  const EVENT = {
    id: 42,
    title: 'Tuesday Evening Meditation',
    label: 'Tuesday Evening Meditation',
    eventType: 'offline',
    manager: MANAGER.id,
    schedule: { firstDate: '2027-01-06T10:00:00.000Z', firstDate_tz: 'Europe/London' },
  }

  const deliver = async (activityLog: unknown[]) => {
    const { payload, sendEmail } = stubEmailPayload()
    const req = {
      payload: Object.assign(payload, {
        findByID: async ({ collection }: { collection: string }) =>
          collection === 'managers' ? MANAGER : EVENT,
      }),
    }

    const outcome = await DELIVERERS.registration.deliver({
      req: req as never,
      submission: {
        id: 7,
        type: 'registration',
        senderEmail: 'sam@example.com',
        event: EVENT.id,
        uuid: 'f0e1d2c3-b4a5-4968-8778-695a4b3c2d1e',
        startingAt: '2027-01-13T10:00:00.000Z',
        submissionData: [{ field: 'name', value: 'Sam Seeker' }],
        activityLog,
      } as unknown as UserSubmission,
    })

    expect(outcome).toMatchObject({ ok: true })
    const managerMessage = sendEmail.mock.calls.at(-1)![0]
    expect(managerMessage.to).toBe(MANAGER.email)
    return managerMessage
  }

  it('words a first signup as a new registration', async () => {
    const { subject, html } = await deliver([])

    expect(subject).toBe('New signup for Tuesday Evening Meditation')
    expect(html).toContain('has signed up for')
  })

  /**
   * The discriminator is the entry `mergeRepeatRegistration` appends when it
   * folds a repeat signup into the row the sender already held. The merge also
   * puts that row back to `pending`, which is what re-queues this delivery.
   */
  it('words a repeat signup as an update', async () => {
    const { subject, html } = await deliver([
      {
        at: '2026-11-10T09:00:00.000Z',
        type: REGISTRATION_UPDATE_LOG_TYPE,
        key: '2026-11-10T09:00:00.000Z',
        cells: { activity: { text: 'Registered again — details updated' } },
      },
    ])

    expect(subject).toBe('Updated signup for Tuesday Evening Meditation')
    expect(html).toContain('has updated their signup for')
  })

  /**
   * ⚠ **A `delivery` entry is not an update.** `DeliverSubmissions` logs one
   * per attempt, failures included, so a retried first registration carries
   * one — and reading "has this been delivered" rather than "has this been
   * merged" would announce a brand-new signup as an update.
   */
  it('words a retried first signup as a new registration', async () => {
    const { subject } = await deliver([
      {
        at: '2026-11-10T09:00:00.000Z',
        type: 'delivery',
        key: '2026-11-10T09:00:00.000Z',
        ok: false,
        cells: { activity: { text: 'Delivery failed: smtp timeout' } },
      },
    ])

    expect(subject).toBe('New signup for Tuesday Evening Meditation')
  })

  /**
   * The registrant's own language, and only theirs. `title` is stored per offered
   * language, so the language the read names decides the name of the class in the
   * subject, the body and `invite.ics` — while the manager's notice beside it names
   * the class by `label`, the unlocalized name the admin lists it under.
   */
  it('names the class in the registrant’s language, and the manager’s by its label', async () => {
    const { payload, sendEmail } = stubEmailPayload()
    const locales: (string | undefined)[] = []
    const req = {
      payload: Object.assign(payload, {
        findByID: async ({ collection, locale }: { collection: string; locale?: string }) => {
          if (collection === 'managers') return MANAGER
          locales.push(locale)
          return locale === 'es' ? { ...EVENT, title: 'Meditación del martes' } : EVENT
        },
      }),
    }

    const outcome = await DELIVERERS.registration.deliver({
      req: req as never,
      submission: {
        id: 7,
        type: 'registration',
        senderEmail: 'sam@example.com',
        event: EVENT.id,
        uuid: 'f0e1d2c3-b4a5-4968-8778-695a4b3c2d1e',
        submissionData: [
          { field: 'name', value: 'Sam Seeker' },
          { field: 'locale', value: 'es' },
        ],
        activityLog: [],
      } as unknown as UserSubmission,
    })

    expect(outcome).toMatchObject({ ok: true })
    expect(locales).toContain('es')
    const [confirmation, notification] = sendEmail.mock.calls.map(([message]) => message)
    expect(confirmation.subject).toContain('Meditación del martes')
    expect(confirmation.to).toBe('sam@example.com')
    expect(notification.to).toBe(MANAGER.email)
    expect(notification.subject).toBe('New signup for Tuesday Evening Meditation')
  })
})

/**
 * The one deliverer whose success does not settle its row, driven for real —
 * so the registry entry above is pinned to a deliverer that genuinely sends.
 */
describe('deliverProposal', () => {
  it('emails a reviewer and reports success', async () => {
    const { payload, sendEmail } = stubEmailPayload()

    const outcome = await DELIVERERS.proposal.deliver({
      req: { payload } as never,
      submission: {
        id: 3,
        type: 'proposal',
        senderEmail: 'aria@example.com',
        proposed: { eventType: 'offline' },
        submissionData: [],
      } as unknown as UserSubmission,
    })

    expect(sendEmail).toHaveBeenCalledOnce()
    expect(outcome).toMatchObject({ ok: true })
  })

  // This submission names no event and sits in no region, so it falls to the
  // system contact — the one branch that reports.
  it('reports an unrouted proposal as a notice, tagged with the deployment', async () => {
    const { payload } = stubEmailPayload()

    await DELIVERERS.proposal.deliver({
      req: { payload } as never,
      submission: {
        id: 3,
        type: 'proposal',
        senderEmail: 'aria@example.com',
        proposed: { eventType: 'offline' },
        submissionData: [],
      } as unknown as UserSubmission,
    })

    expect(sentry.captureMessage).toHaveBeenCalledOnce()
    expect(sentry.captureMessage.mock.calls[0]![0]).toBe('deliverProposal: no manager to notify')
    const context = capturedFrom(sentry.captureMessage)
    expect(context.level).toBe('info')
    expect(context.extra).toMatchObject({ submissionId: 3 })
  })
})
