import type { Payload } from 'payload'

import * as Sentry from '@sentry/nextjs'
import { afterAll, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { toLogRow } from '@/fields'
import { ExpireEvents } from '@/jobs/ExpireEvents/ExpireEvents'
import {
  type EventBookkeeping,
  updateEventBookkeeping,
} from '@/lib/events/updateEventWithoutValidation'
import { asNotificationLog, buildVerificationEntry } from '@/lib/eventVerification/log'
import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { withActor } from '@/lib/stateMachine/actor'
import { MAIL_DAILY_SHARES } from '@/plugins/email'

import { setLifecycleState } from '../utils/lifecycleFixtures'
import { capturedFrom, type CapturedContext } from '../utils/sentryCapture'
import {
  expectEventWriteRefused,
  storeEventOverImageLimit,
  storeInvalidEvent,
} from '../utils/storeInvalidEvent'
import { runTaskHandler } from '../utils/taskRunner'
import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

// Mocking the helper rather than `@/lib/env` keeps the bootstrapped Payload
// instance's own env intact. Default `true` leaves every other case here
// running the job exactly as production does.
const { isEnabledMock } = vi.hoisted(() => ({ isEnabledMock: vi.fn(() => true) }))

vi.mock('@/jobs/ExpireEvents/featureFlag', () => ({
  isEventVerificationEnabled: isEnabledMock,
}))

vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  // `resolveRecipients` reports a missing region manager this way, so any stage
  // that escalates to the region (`escalated` onward) reaches it. Without the
  // export the whole per-event step throws and the stage never advances.
  captureMessage: vi.fn(),
}))

const runTask = (payload: Payload) => runTaskHandler(ExpireEvents, { payload })

/** Make `payload.findByID` throw for one event id (mimics a broken record), pass through otherwise. */
function failEventLoad(payload: Payload, failingId: number) {
  const original = payload.findByID.bind(payload)
  return vi.spyOn(payload, 'findByID').mockImplementation(((
    args: Parameters<typeof payload.findByID>[0],
  ) => {
    if (args.collection === 'events' && args.id === failingId) {
      throw new Error('simulated per-event processing failure')
    }
    return original(args)
  }) as typeof payload.findByID)
}

const DUE = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() // 24h ago

/** The message fields these cases read. `replyTo` is narrowed from nodemailer's own union. */
type Sent = { to?: unknown; replyTo?: { name?: string; address?: string } }

/** The run's messages to one address. A run emails every due event's recipients. */
const sentTo = (sendEmail: { mock: { calls: unknown[][] } }, email: string): Sent[] =>
  sendEmail.mock.calls
    .map((call) => call[0] as Sent)
    .filter((message) => String(message.to ?? '').includes(email))

const reload = (payload: Payload, id: number, trash = false) =>
  payload.findByID({ collection: 'events', id, overrideAccess: true, depth: 0, trash })

async function createDueEvent(
  payload: Payload,
  title: string,
  overrides: Record<string, unknown> = {},
  dueAt: string = DUE,
) {
  const event = await testData.createEvent(payload, {
    title,
    verificationStage: 'verified',
    // ⚠ **Published, because the ladder is about listed classes.** A draft gets
    // no watermark and is left alone (#1120 decision 3) — the case below pins
    // that, and every other case here would be vacuous without this.
    _status: 'published',
    ...overrides,
  } as never)
  // The handler only picks up events whose nextCheckAt has passed. `skipVerifyHook`
  // is the same context flag the real job uses so the verifyOnSave beforeChange
  // hook does not clobber our backdated value with `now + cadence`.
  await payload.update({
    collection: 'events',
    id: event.id,
    data: { nextCheckAt: dueAt },
    context: { skipVerifyHook: true },
  })
  return event
}

/** The row `updateByID` reads as current, selected the way Payload selects it. */
async function latestVersion(payload: Payload, id: number) {
  const { docs } = await payload.findVersions({
    collection: 'events',
    where: { parent: { equals: id } },
    sort: '-updatedAt',
    limit: 1,
    overrideAccess: true,
  })
  return docs[0]?.version
}

describe('ExpireEvents job', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
  })

  afterAll(async () => {
    await cleanup()
  })

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('declares the single-run concurrency lock and processes each due event once', async () => {
    // The lock itself is enforced by Payload's queue at runtime. What's under our
    // control (and what this asserts) is that the task declares it correctly.
    const concurrency = ExpireEvents.concurrency as
      { key: (args: { input: unknown; queue: string }) => string; exclusive?: boolean } | undefined
    expect(concurrency).toBeDefined()
    expect(concurrency!.exclusive).toBe(true)
    expect(concurrency!.key({ input: {}, queue: 'nightly' })).toBe('expireEvents')

    await createDueEvent(payload, 'Event 1')
    await createDueEvent(payload, 'Event 2')

    const result = await runTask(payload)

    // Both due events attempted exactly once, none failed.
    expect(result.processed).toBe(2)
    expect(result.failed).toBe(0)
  })

  it('captures a per-event processing failure to Sentry with the event id', async () => {
    const failing = await createDueEvent(payload, 'Failing')
    await createDueEvent(payload, 'Healthy')

    const spy = failEventLoad(payload, failing.id)
    try {
      const result = await runTask(payload)

      // The failure is caught, counted, and reported to Sentry tagged with the event id.
      expect(result.failed).toBe(1)
      expect(Sentry.captureException).toHaveBeenCalledTimes(1)
      expect(capturedFrom(vi.mocked(Sentry.captureException)).extra).toMatchObject({
        eventId: failing.id,
        dueSince: DUE,
      })
    } finally {
      spy.mockRestore()
    }
  })

  it('continues the sweep after a per-event failure', async () => {
    const failing = await createDueEvent(payload, 'Failing')
    await createDueEvent(payload, 'Healthy')

    const spy = failEventLoad(payload, failing.id)
    try {
      const result = await runTask(payload)

      // At least our two events were attempted and exactly one failed (the one we
      // forced) — so the sweep did not abort on the first failure. It kept going
      // and processed the healthy event. (>= 2 because a failed event from an
      // earlier test stays due — the failure means it never advanced.)
      expect(result.processed).toBeGreaterThanOrEqual(2)
      expect(result.failed).toBe(1)
    } finally {
      spy.mockRestore()
    }
  })

  it('holds the latest due past the nightly budget, and reminds them the next night', async () => {
    const shared = {
      manager: (await testData.createManager(payload)).id,
      region: (await testData.createRegion(payload)).id,
    }
    const longDue = new Date(Date.parse(DUE) - 24 * 60 * 60 * 1000).toISOString()
    for (let index = 0; index < MAIL_DAILY_SHARES.reminders; index += 1) {
      await createDueEvent(payload, `Long due ${index}`, shared, longDue)
    }
    // Made last, so an unsorted sweep, which runs newest first, would reach it in time.
    const held = await createDueEvent(payload, 'Just due', shared)

    const firstNight = await runTask(payload)
    expect(firstNight.remindersSent).toBe(MAIL_DAILY_SHARES.reminders)
    expect(firstNight.held).toBeGreaterThan(0)
    const after = await reload(payload, held.id)
    expect(after).toMatchObject({ nextCheckAt: DUE, verificationStage: 'verified' })

    await runTask(payload)
    expect((await reload(payload, held.id)).verificationStage).toBe('reminded')
  })

  /**
   * 2027-01-01: once the allowance was gone every later refusal reported itself, one entry
   * per class still due. `sendNotification` swallowed it, so no caught error ever reached
   * the sweep to stop it.
   */
  it('stops on a spent mail quota and leaves the rest for tomorrow', async () => {
    const shared = {
      manager: (await testData.createManager(payload)).id,
      region: (await testData.createRegion(payload)).id,
    }
    for (const title of ['Quota 1', 'Quota 2', 'Quota 3']) {
      await createDueEvent(payload, title, shared)
    }
    const sendEmail = vi
      .spyOn(payload, 'sendEmail')
      .mockRejectedValue(new Error('Error sending email: 429 daily_quota_exceeded - Spent.'))
    onTestFinished(() => sendEmail.mockRestore())

    const result = await runTask(payload)

    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ failed: 1, remindersSent: 0 })
    expect(result.held).toBeGreaterThanOrEqual(2)
  })

  // Publish side effects (#603): finishing must NOT unpublish, because a finished event's Atlas
  // page has to keep resolving for late arrivals. The unverified ladder is unchanged and still
  // unpublishes at `expired`.
  describe('publish side effects', () => {
    /**
     * Put a due event into a given stage. Stage / nextCheckAt / _status are set
     * in one `skipVerifyHook` update so the verifyOnSave hook does not reset the
     * stage to `verified` and stamp a future nextCheckAt.
     */
    async function createDueEventAtStage(
      payload: Payload,
      title: string,
      stage: 'verified' | 'urgent' | 'expired',
      overrides: Record<string, unknown> = {},
    ) {
      const event = await testData.createEvent(payload, { title, ...overrides } as never)
      await setLifecycleState({
        payload,
        collection: 'events',
        id: event.id,
        data: { verificationStage: stage, nextCheckAt: DUE, _status: 'published' },
      })
      return reload(payload, event.id)
    }

    it('marks a run-out event finished and arms retention without unpublishing it', async () => {
      const event = await createDueEventAtStage(payload, 'Ran Out', 'verified', {
        inactive: false,
        eventType: 'online',
        onlineUrl: 'https://example.com/ran-out',
        // A one-off in the recent past — finished, but within the 6-month
        // retention window, so the cleanup sweep must NOT trash it this run.
        schedule: {
          firstDate: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(),
          firstDate_tz: 'Europe/London',
        },
      })
      expect(event._status).toBe('published')

      const result = await runTask(payload)
      expect(result.finished).toBeGreaterThanOrEqual(1)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('finished')
      // Re-armed at the retention deadline, not cleared: `finished` is a dwell
      // state, and the watermark is how the job finds it again to trash it.
      expect(new Date(after.nextCheckAt as string).getTime()).toBeGreaterThan(Date.now())
      // The whole point: still published, so webPath/webUrl stay resolvable.
      expect(after._status).toBe('published')
      expect(after.webPath).toBeTruthy()
      expect(after.webUrl).toBeTruthy()
    })

    it('does not finish an event whose recurrence never ends', async () => {
      const event = await createDueEventAtStage(payload, 'Still Running', 'verified', {
        inactive: false,
        eventType: 'online',
        onlineUrl: 'https://example.com/running',
        schedule: {
          firstDate: '2021-02-01T10:00:00.000Z',
          firstDate_tz: 'Europe/London',
          recurrenceType: 'DAILY',
          interval: 1,
        },
      })

      await runTask(payload)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).not.toBe('finished')
      expect(after._status).toBe('published')
    })

    it('still unpublishes an unverified event at the urgent → expired step', async () => {
      // inactive, so the finished-check can never claim it — it must take the ladder.
      const event = await createDueEventAtStage(payload, 'Gone Unverified', 'urgent')

      await runTask(payload)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('expired')
      expect(after._status).toBe('draft')
    })

    it('still trashes an expired event after the grace period', async () => {
      const event = await createDueEventAtStage(payload, 'Long Expired', 'expired')

      const result = await runTask(payload)
      expect(result.trashed).toBeGreaterThanOrEqual(1)

      const after = await payload.findByID({
        collection: 'events',
        id: event.id,
        overrideAccess: true,
        depth: 0,
        trash: true,
      })
      expect(after.deletedAt).toBeTruthy()
    })
  })

  // Watermark-driven transitions. Pre-adoption (unverified/denied) events and the
  // finished-retention terminal have no sweep of their own: each one sets `nextCheckAt`, so the
  // single due-query above reaches them like any other stage. These pin that the watermark is
  // armed on write and honoured on run.
  describe('watermark-driven transitions', () => {
    /** An event at a pre-adoption stage (no manager). */
    async function createUnmanagedEvent(
      payload: Payload,
      title: string,
      stage: 'unverified' | 'denied',
      overrides: Record<string, unknown> = {},
    ) {
      const event = await testData.createEvent(payload, {
        title,
        manager: null,
        verificationStage: stage,
        ...overrides,
      } as never)
      // Pin the stage + publish state; `nextCheckAt` is deliberately NOT set
      // here — the syncUnmanagedCheckAt hook derives it from the schedule, and
      // that is precisely what these tests exercise.
      await setLifecycleState({
        payload,
        collection: 'events',
        id: event.id,
        data: { verificationStage: stage, _status: 'published' },
      })
      return reload(payload, event.id)
    }

    const RAN_OUT_RECENTLY = {
      inactive: false,
      eventType: 'online',
      onlineUrl: 'https://example.com/stale',
      // One-off two months back: schedule has run out, within retention.
      schedule: {
        firstDate: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(),
        firstDate_tz: 'Europe/London',
      },
    }

    const ONGOING = {
      inactive: false,
      eventType: 'online',
      onlineUrl: 'https://example.com/ongoing',
      schedule: {
        firstDate: '2021-02-01T10:00:00.000Z',
        firstDate_tz: 'Europe/London',
        recurrenceType: 'DAILY',
        interval: 1,
      },
    }

    it('arms the watermark from the schedule on save, so the due-query can reach it', async () => {
      const event = await createUnmanagedEvent(payload, 'Armed', 'unverified', RAN_OUT_RECENTLY)
      // Set to the schedule end — in the past, so it is due right now.
      expect(event.nextCheckAt).toBeTruthy()
      expect(new Date(event.nextCheckAt as string).getTime()).toBeLessThan(Date.now())
    })

    it('finishes an unverified event whose schedule ran out (published stays)', async () => {
      const event = await createUnmanagedEvent(
        payload,
        'Stale Unverified',
        'unverified',
        RAN_OUT_RECENTLY,
      )

      const result = await runTask(payload)
      expect(result.finished).toBeGreaterThanOrEqual(1)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('finished')
      expect(after._status).toBe('published')
      expect(after.deletedAt ?? null).toBeNull() // within retention — not trashed
      // Re-armed at the retention deadline rather than cleared, which is how
      // the retention transition becomes reachable at all.
      expect(new Date(after.nextCheckAt as string).getTime()).toBeGreaterThan(Date.now())
    })

    it('finishes a denied event whose schedule ran out', async () => {
      const event = await createUnmanagedEvent(payload, 'Stale Denied', 'denied', RAN_OUT_RECENTLY)

      await runTask(payload)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('finished')
    })

    it('never arms a watermark for an ongoing recurrence — it can never come due', async () => {
      const event = await createUnmanagedEvent(payload, 'Ongoing Unverified', 'unverified', ONGOING)
      expect(event.nextCheckAt ?? null).toBeNull()

      await runTask(payload)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('unverified')
    })

    it('never arms a watermark for an inactive (dormant) event', async () => {
      const event = await createUnmanagedEvent(payload, 'Dormant Unverified', 'unverified')
      expect(event.nextCheckAt ?? null).toBeNull()

      await runTask(payload)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('unverified')
    })

    it('does not advance a pre-adoption event through the reminder ladder even when due', async () => {
      // Force a (stray) due watermark onto a dormant unverified event: the due query picks it up,
      // the finished-check skips it (inactive), and its rule has no ladder transition — so nothing
      // may change, and the drift guard must clear the stale watermark rather than leave it
      // re-processing every night.
      const event = await createUnmanagedEvent(payload, 'Due Unverified', 'unverified')
      await payload.update({
        collection: 'events',
        id: event.id,
        data: { nextCheckAt: DUE },
        context: { skipVerifyHook: true },
      })

      const result = await runTask(payload)
      expect(result.failed).toBe(0)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('unverified')
      expect(after._status).toBe('published')
      expect(after.nextCheckAt ?? null).toBeNull()
    })

    it('trashes a finished event once its retention watermark comes due', async () => {
      const event = await createUnmanagedEvent(payload, 'Ancient Finished', 'unverified', {
        inactive: false,
        eventType: 'online',
        onlineUrl: 'https://example.com/ancient',
        schedule: { firstDate: '2021-02-01T10:00:00.000Z', firstDate_tz: 'Europe/London' },
      })

      // First run finishes it and arms retention ~6 months past the schedule
      // end — which, for a 2021 schedule, is already behind us.
      await runTask(payload)
      const finished = await reload(payload, event.id)
      expect(finished.verificationStage).toBe('finished')
      expect(new Date(finished.nextCheckAt as string).getTime()).toBeLessThan(Date.now())

      // Second run sees it due and trashes it — crucially it is NOT re-finished
      // (which would push retention out another 6 months, forever).
      const result = await runTask(payload)
      expect(result.trashed).toBeGreaterThanOrEqual(1)

      const after = await reload(payload, event.id, true)
      expect(after.verificationStage).toBe('finished')
      expect(after.deletedAt).toBeTruthy()
    })

    it('keeps a recently finished event out of the trash', async () => {
      const event = await createUnmanagedEvent(
        payload,
        'Recent Finished',
        'unverified',
        RAN_OUT_RECENTLY,
      )

      // Finishes on the first run. Its retention sits ~4 months out.
      await runTask(payload)
      // A second run must not touch it — it is no longer due.
      await runTask(payload)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('finished')
      expect(after.deletedAt ?? null).toBeNull()
    })
    it('keeps a verify that lands while the run is still sending its reminders', async () => {
      // The interleave: the send is what takes seconds, and a manager pressing
      // Verify in that window used to be overwritten by the stage and log this
      // run had read before it started.
      const manager = await testData.createManager(payload)
      const event = await createDueEvent(payload, 'Verified Mid-Run', { manager: manager.id })
      const verifiedUntil = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()

      const sendEmail = vi.spyOn(payload, 'sendEmail').mockImplementation(async () => {
        await payload.update({
          collection: 'events',
          id: event.id,
          // The writer this stands in for: a manager following a verify link
          // while the run is still sending. Naming it is what the guard reads.
          context: withActor({ skipVerifyHook: true }, EVENT_MACHINE, 'verify'),
          data: {
            verificationStage: 'verified',
            nextCheckAt: verifiedUntil,
            // A verify resets the cycle's log to its own first entry.
            activityLog: [
              toLogRow(
                buildVerificationEntry(
                  'verify-action',
                  { id: manager.id, name: 'A manager' },
                  new Date().toISOString(),
                ),
              ),
            ],
          },
          overrideAccess: true,
        })
        return {} as never
      })
      onTestFinished(() => sendEmail.mockRestore())

      const result = await runTask(payload)
      expect(result.advanced).toBe(0)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('verified')
      expect(new Date(after.nextCheckAt as string).toISOString()).toBe(verifiedUntil)

      // Both entries: the verify's, which the run must not write over, and the
      // run's own record of the reminder it really did send.
      const log = asNotificationLog(after.activityLog)
      expect(log.map((entry) => entry.kind)).toEqual(['verification', 'reminder'])
    })
  })

  describe('restoring an event from the trash', () => {
    // A schedule that has already run out: an `inactive` event with none is
    // revived by any save, which is a different branch of the same hook.
    const RAN_OUT = {
      inactive: false,
      eventType: 'online',
      onlineUrl: 'https://example.com/over',
      schedule: {
        firstDate: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(),
        firstDate_tz: 'Europe/London',
      },
    }

    /** What the admin Restore button sends. A trashed row needs the flag. */
    const restore = (id: number) =>
      payload.update({
        collection: 'events',
        id,
        data: { deletedAt: null },
        trash: true,
        overrideAccess: true,
      })

    it("runs a restored finished event's retention from the restore, not the schedule", async () => {
      // The event was trashed because its retention ran out, and a restore
      // leaves that elapsed deadline behind it — so the very next nightly run
      // trashed it again.
      const event = await testData.createEvent(payload, {
        title: 'Restored Finished',
        ...RAN_OUT,
      } as never)
      // The state the case starts from, not a move: `setLifecycleState` writes
      // it beneath the guard, which refuses a stage change naming no writer.
      await setLifecycleState({
        payload,
        collection: 'events',
        id: event.id,
        data: {
          verificationStage: 'finished',
          nextCheckAt: DUE,
          deletedAt: new Date().toISOString(),
        },
      })

      const restored = await restore(event.id)
      expect(restored.verificationStage).toBe('finished')
      expect(new Date(restored.nextCheckAt as string).getTime()).toBeGreaterThan(Date.now())

      await runTask(payload)

      const after = await reload(payload, event.id, true)
      expect(after.deletedAt ?? null).toBeNull()
      expect(after.verificationStage).toBe('finished')
    })

    it('returns a restored managerless event to unverified, so nothing expires it again', async () => {
      // A manager removed from an event already on the ladder leaves this
      // state, which the collection's own validators refuse to write.
      const event = await testData.createEvent(payload, {
        title: 'Restored Expired',
        ...RAN_OUT,
      } as never)
      await storeInvalidEvent(payload, event.id, {
        manager: null,
        verificationStage: 'expired',
        nextCheckAt: DUE,
        deletedAt: new Date().toISOString(),
      })

      const restored = await restore(event.id)
      expect(restored.verificationStage).toBe('unverified')

      await runTask(payload)

      // Back on the ordinary ladder: a listing whose schedule has run out is
      // finished, and carries a fresh retention window. Before this, `expired`
      // plus the elapsed watermark sent it straight back to the trash.
      const after = await reload(payload, event.id, true)
      expect(after.deletedAt ?? null).toBeNull()
      expect(after.verificationStage).toBe('finished')
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  // Invalid stored data (#835) — a row that fails a validator added after it
  // was written. See `updateEventBookkeeping` for why an update re-validates it.
  // ──────────────────────────────────────────────────────────────────────────
  describe('an event whose stored data fails a field validator', () => {
    it('advances one stored without the contact an inactive event must carry', async () => {
      const event = await createDueEvent(payload, 'Invalid Phone')
      await storeInvalidEvent(payload, event.id, { contactPhone: null, contactEmail: null })

      await expectEventWriteRefused(payload, event.id, { nextCheckAt: DUE }, /Contact Phone Number/)

      const result = await runTask(payload)
      expect(result.failed).toBe(0)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('reminded')
      expect(new Date(after.nextCheckAt as string).getTime()).toBeGreaterThan(Date.now())
    })

    it('finishes one stored with more images than `maxRows` allows', async () => {
      const event = await createDueEvent(payload, 'Invalid Images', {
        inactive: false,
        eventType: 'online',
        onlineUrl: 'https://example.com/too-many-images',
        // A one-off two months back, so the finished-check claims it.
        schedule: {
          firstDate: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000).toISOString(),
          firstDate_tz: 'Europe/London',
        },
      })
      await storeEventOverImageLimit(payload, event.id)

      const result = await runTask(payload)
      expect(result.failed).toBe(0)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('finished')
    })

    it('logs the reminder it sent, so a second run does not send it again', async () => {
      const manager = await testData.createManager(payload)
      const event = await createDueEvent(payload, 'Invalid Reminder', { manager: manager.id })
      await storeInvalidEvent(payload, event.id, { contactPhone: null, contactEmail: null })

      const sendEmail = vi.spyOn(payload, 'sendEmail')
      onTestFinished(() => sendEmail.mockRestore())

      await runTask(payload)
      await runTask(payload)

      // Before the fix the log write threw, so the event stayed at `verified`
      // and past due — and the same manager got the same reminder every night.
      expect(sentTo(sendEmail, manager.email)).toHaveLength(1)

      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('reminded')
      expect(asNotificationLog(after.activityLog).some((entry) => entry.kind === 'reminder')).toBe(
        true,
      )
    })

    // What Payload 3.90's `fieldsToValidate` buys the bookkeeping helper: the
    // stored contact still passes unchecked, but a field the write submits is
    // validated. Before 3.90 both were skipped.
    it('still refuses a bad value in a field the bookkeeping write submits', async () => {
      const event = await createDueEvent(payload, 'Invalid Bookkeeping Value')
      await storeInvalidEvent(payload, event.id, { contactPhone: null, contactEmail: null })

      const write = (verificationStage: string) =>
        updateEventBookkeeping({
          payload,
          id: event.id,
          data: { verificationStage } as EventBookkeeping,
          // The job is this helper's caller, and the guard reads the writer off
          // the write's own context.
          context: withActor(undefined, EVENT_MACHINE, 'job:expireEvents'),
        })

      // A submitted field is still validated — the stored contact above is not.
      await expect(
        updateEventBookkeeping({
          payload,
          id: event.id,
          data: { _status: 'not-a-status' } as unknown as EventBookkeeping,
        }),
      ).rejects.toThrow(/invalid/i)

      // ⚠ A stage outside the table is refused ahead of that, by the lifecycle
      // guard: a collection `beforeChange` hook runs before the field walk that
      // validates, so the select's own message is never reached (#1121).
      await expect(write('not-a-stage')).rejects.toThrow(/verificationStage/)
      await expect(write('reminded')).resolves.toBe(true)
      expect((await reload(payload, event.id)).verificationStage).toBe('reminded')
    })

    // Valid stored data on purpose: the second half is an ordinary editor save,
    // which an invalid event would refuse for the reason this block is about.
    // The property is the job's write mechanism, which is the same either way.
    it('leaves the latest version row carrying what the advance wrote', async () => {
      const event = await createDueEvent(payload, 'Version In Step')

      await runTask(payload)
      const after = await reload(payload, event.id)
      expect(after.verificationStage).toBe('reminded')

      const latest = await latestVersion(payload, event.id)
      expect(latest?.verificationStage).toBe(after.verificationStage)
      expect(latest?.nextCheckAt).toBe(after.nextCheckAt)
      expect(latest?._status).toBe(after._status)

      // The half a raw `db.updateOne` would fail: the next update starts from
      // the version row, so a stale one writes the pre-advance stage back out.
      await payload.update({
        collection: 'events',
        id: event.id,
        data: { contactName: 'Renamed' },
        context: { skipVerifyHook: true },
        overrideAccess: true,
      })
      const reread = await reload(payload, event.id)
      expect(reread.verificationStage).toBe(after.verificationStage)
      expect(reread.nextCheckAt).toBe(after.nextCheckAt)
    })

    // Whether a failure repeats is read off this tag's own occurrence history in
    // Sentry, so the tag is what has to be there — an extra is not indexed and
    // cannot be filtered on.
    it('tags a per-event failure with the event id, and reports its watermark', async () => {
      const dueSince = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
      const event = await createDueEvent(payload, 'Long Overdue', {}, dueSince)

      const spy = failEventLoad(payload, event.id)
      try {
        await runTask(payload)

        const reported = capturedFrom(vi.mocked(Sentry.captureException))
        expect(reported.tags).toMatchObject({ 'expire_events.event_id': String(event.id) })
        expect(reported.extra).toMatchObject({ eventId: event.id, dueSince })
      } finally {
        spy.mockRestore()
      }
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('paused by EVENT_VERIFICATION_ENABLED', () => {
    it('leaves a due event byte-identical and sends nothing', async () => {
      const event = await createDueEvent(payload, 'Paused')
      const before = await reload(payload, event.id, true)

      const sendEmail = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
      onTestFinished(() => sendEmail.mockRestore())
      // `...Once` self-expires, so no reset is owed to the cases after this one.
      isEnabledMock.mockReturnValueOnce(false)

      const result = await runTask(payload)

      // Zeroed, so `outputSchema` is unchanged by the pause.
      expect(result).toEqual({
        processed: 0,
        finished: 0,
        advanced: 0,
        trashed: 0,
        remindersSent: 0,
        held: 0,
        failed: 0,
      })
      expect(sendEmail).not.toHaveBeenCalled()

      const after = await reload(payload, event.id, true)
      expect(after.verificationStage).toBe(before.verificationStage)
      expect(after.nextCheckAt).toBe(before.nextCheckAt)
      expect(after.activityLog).toEqual(before.activityLog)
      expect(after._status).toBe(before._status)
      expect(after.deletedAt ?? null).toBeNull()
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('the Reply-To a verification reminder carries', () => {
    /**
     * How many times the run walked one event's region chain. Scoped to the chain starting at
     * `regionId`, because a run processes every due event in the database and each contributes a
     * walk of its own — and told apart from the run's other region reads by selecting `managers`,
     * which is the whole reason it reads.
     */
    const chainLookups = (find: { mock: { calls: unknown[][] } }, regionId: number): number =>
      find.mock.calls.filter((call) => {
        const args = call[0] as {
          collection?: string
          where?: { id?: { in?: unknown } }
          select?: { managers?: unknown }
        }
        return (
          args.collection === 'regions' &&
          Array.isArray(args.where?.id?.in) &&
          (args.where.id.in as unknown[]).includes(regionId) &&
          args.select?.managers === true
        )
      }).length

    /** What a mocked `captureMessage` reported about one event. */
    const capturesFor = (eventId: number) =>
      vi
        .mocked(Sentry.captureMessage)
        .mock.calls.filter(
          (call) => (call[1] as CapturedContext | undefined)?.extra?.eventId === eventId,
        )

    /** A due event under a region that has a manager of its own. */
    async function createEventUnderRegion(
      title: string,
      options: { ownManagerRunsTheRegion?: boolean } = {},
    ) {
      const manager = await testData.createManager(payload, { name: `${title} Manager` })
      const regionManager = options.ownManagerRunsTheRegion
        ? manager
        : await testData.createManager(payload, { name: `${title} Region Manager` })
      const region = await testData.createRegion(payload, { managers: [regionManager.id] } as never)
      const event = await createDueEvent(payload, title, {
        manager: manager.id,
        region: region.id,
      })
      return { event, manager, region, regionManager }
    }

    /**
     * Put the event on the stage whose reminder escalates. The create cannot:
     * `syncVerificationOnSave` re-verifies on every save carrying a manager,
     * so a stage handed to `createDueEvent` is written back to `verified` and
     * the case would silently assert the `due` level twice.
     */
    const escalate = (id: number) =>
      setLifecycleState({
        payload,
        collection: 'events',
        id,
        data: { verificationStage: 'reminded' },
      })

    it('points the event manager at the nearest region manager, from the first reminder', async () => {
      const { event, manager, regionManager } = await createEventUnderRegion('Due Under Region')

      const sendEmail = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
      onTestFinished(() => sendEmail.mockRestore())

      await runTask(payload)

      // `due` escalates to nobody, so this stage used to look no region
      // manager up at all and its reminder replied to the admin inbox.
      expect((await reload(payload, event.id)).verificationStage).toBe('reminded')
      expect(sentTo(sendEmail, manager.email)[0]?.replyTo).toEqual({
        name: 'Due Under Region Region Manager',
        address: regionManager.email,
      })
    })

    it('leaves the region manager’s own escalation copy replying nowhere', async () => {
      const { event, manager, region, regionManager } = await createEventUnderRegion('Escalating')
      await escalate(event.id)

      const find = vi.spyOn(payload, 'find')
      const sendEmail = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
      onTestFinished(() => {
        find.mockRestore()
        sendEmail.mockRestore()
      })

      await runTask(payload)

      expect((await reload(payload, event.id)).verificationStage).toBe('escalated')

      const toRegionManager = sentTo(sendEmail, regionManager.email)
      expect(toRegionManager).toHaveLength(1)
      expect('replyTo' in toRegionManager[0]).toBe(false)
      // The same run's other copy still replies to them.
      expect(sentTo(sendEmail, manager.email)[0]?.replyTo?.address).toBe(regionManager.email)
      // Two recipients, one lookup.
      expect(chainLookups(find, region.id)).toBe(1)
    })

    it('sends no Reply-To, and reports nothing, when the event manager runs the region', async () => {
      const { event, manager } = await createEventUnderRegion('Own Region', {
        ownManagerRunsTheRegion: true,
      })

      const sendEmail = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
      onTestFinished(() => sendEmail.mockRestore())

      await runTask(payload)

      // Nobody distinct up the chain. An empty header value is invalid, so the
      // key is absent rather than blank.
      expect('replyTo' in sentTo(sendEmail, manager.email)[0]).toBe(false)
      // And at `due` that absence is ordinary, not an incident.
      expect(capturesFor(event.id)).toHaveLength(0)
    })

    it('still reports that absence once the reminder escalates', async () => {
      const { event } = await createEventUnderRegion('Own Region Escalating', {
        ownManagerRunsTheRegion: true,
      })
      await escalate(event.id)

      const sendEmail = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
      onTestFinished(() => sendEmail.mockRestore())

      await runTask(payload)

      // The other direction of the case above, and the half the new lookup
      // could have silenced: from `escalated` on there is somebody who should
      // have been there, so the absence is worth a report.
      expect(capturesFor(event.id)).toHaveLength(1)
    })
  })
})
