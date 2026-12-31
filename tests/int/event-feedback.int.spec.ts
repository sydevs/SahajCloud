/**
 * Integration tests for registrant confirm/deny voting on unverified events:
 * uuid-possession access on the built-in Registrations update, the client
 * field whitelist, the vote gate, the community-feedback sync (Wilson score +
 * denied threshold), and the post-event follow-up job.
 */
import type { Payload, PayloadRequest } from 'payload'

import { randomUUID } from 'node:crypto'

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { asLog } from '@/fields'
import { SendPostEventFollowUps } from '@/jobs/RegistrationNotifications/SendPostEventFollowUps'
import { readCommunityFeedback } from '@/lib/eventVerification/communityFeedback'
import type { Event, Manager, UserSubmission } from '@/payload-types'
import { hasPermission } from '@/plugins/access'
import { USER_EMAIL_FROM } from '@/plugins/email'

import { expectEventWriteRefused, storeEventOverImageLimit } from '../utils/storeInvalidEvent'
import { runTaskHandler } from '../utils/taskRunner'
import { createData, testData, type FixtureOverrides } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

describe('Event feedback (registrant voting)', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let manager: Manager

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    manager = await testData.createManager(payload, { email: 'feedback-manager@example.com' })
  })

  afterAll(async () => {
    await cleanup()
  })

  /** A published, managerless, unverified event — the votable state. */
  async function createUnverifiedEvent(): Promise<Event> {
    const event = await testData.createEvent(payload, {
      manager: null,
      verificationStage: 'unverified',
      _status: 'published',
    })
    return payload.update({
      collection: 'events',
      id: event.id,
      data: { verificationStage: 'unverified', _status: 'published' },
      context: { skipVerifyHook: true },
      overrideAccess: true,
    }) as Promise<Event>
  }

  /**
   * The registrant's address is the row's own `senderEmail` column and their
   * name a `submissionData` pair — `prepareUserSubmission` upserts the `users`
   * row from those, so the join is the derived copy and nothing here sets it.
   */
  async function createRegistration(
    eventId: number,
    overrides: FixtureOverrides<UserSubmission> = {},
  ): Promise<UserSubmission> {
    return payload.create({
      collection: 'user-submissions',
      data: createData<'user-submissions'>({
        type: 'registration',
        event: eventId,
        senderEmail: `voter-${randomUUID().slice(0, 8)}@example.com`,
        submissionData: [{ field: 'name', value: 'Voter' }],
        ...overrides,
      }),
      overrideAccess: true,
    }) as Promise<UserSubmission>
  }

  /** The Atlas widget's shape: a client user + the uuid it proves it holds. */
  const clientReq = (registrationUuid?: string) =>
    ({
      payload,
      headers: new Headers(),
      user: {
        id: 4242,
        collection: 'clients',
        enabled: true,
        roles: ['sahaj-atlas-client'],
      },
      // Both, as `createPayloadRequest` sets them on a real REST request —
      // the fixture used to set only `query`, which is why it could not tell
      // that the access helper's `searchParams` fallback was unreachable.
      query: registrationUuid ? { registrationUuid } : {},
      searchParams: new URLSearchParams(registrationUuid ? { registrationUuid } : {}),
      context: {},
    }) as unknown as PayloadRequest

  const voteAsClient = (
    registration: UserSubmission,
    vote: 'confirmed' | 'denied',
    uuid?: string,
  ) =>
    payload.update({
      collection: 'user-submissions',
      id: registration.id,
      data: { eventFeedback: vote } as never,
      overrideAccess: false,
      req: clientReq(uuid ?? registration.uuid ?? undefined),
    })

  /**
   * Vote the way the only real writer does — the server action behind the CMS-hosted
   * `/registrations/feedback` page, which writes with `overrideAccess: true` behind a signed
   * token and a button press (`src/app/(frontend)/registrations/feedback/actions.ts`). The gate
   * and the roll-up below are properties of that write, not of the client grant #723 removed.
   */
  const vote = (registration: UserSubmission, verdict: 'confirmed' | 'denied') =>
    payload.update({
      collection: 'user-submissions',
      id: registration.id,
      data: { eventFeedback: verdict } as never,
      overrideAccess: true,
    })

  const reloadEvent = (id: number) =>
    payload.findByID({
      collection: 'events',
      id,
      depth: 0,
      overrideAccess: true,
      draft: true,
    }) as Promise<Event>

  describe('no client write path (#723)', () => {
    // The uuid-possession grant, its access branch, and the field whitelist
    // beside it are gone. They were never on the path a vote takes: the
    // CMS-hosted `/registrations/feedback` page records it with
    // `overrideAccess`, which is what every case below this block exercises.
    it('refuses a client vote even with the right uuid', async () => {
      const event = await createUnverifiedEvent()
      const registration = await createRegistration(event.id)

      await expect(voteAsClient(registration, 'confirmed')).rejects.toThrow()

      const after = (await payload.findByID({
        collection: 'user-submissions',
        id: registration.id,
        depth: 0,
        overrideAccess: true,
      })) as UserSubmission
      expect(after.eventFeedback).toBeFalsy()
    })

    it('grants the atlas client no update on the intake', () => {
      const clientUser = { id: 1, collection: 'clients', roles: ['sahaj-atlas-client'] } as never
      // Contrast, so this cannot pass merely because the fixture is inert.
      expect(
        hasPermission({ user: clientUser, collection: 'user-submissions', operation: 'create' }),
      ).toBe(true)
      expect(
        hasPermission({ user: clientUser, collection: 'user-submissions', operation: 'update' }),
        'client should not update user-submissions',
      ).toBe(false)
    })
  })

  describe('vote gate', () => {
    it('refuses feedback once the event is verified (adopted)', async () => {
      const event = await createUnverifiedEvent()
      const registration = await createRegistration(event.id)
      await payload.update({
        collection: 'events',
        id: event.id,
        data: { manager: manager.id }, // adoption → verified
        overrideAccess: true,
      })

      await expect(vote(registration, 'denied')).rejects.toMatchObject({
        status: 409,
        data: { code: 'feedback_closed' },
      })
    })

    it('refuses a vote once the event is trashed', async () => {
      // A trashed event is invisible to the gate's lookup, so it refuses like
      // any closed listing. Previously untested, and worth pinning: withdrawing
      // a listing has to stop the votes that decide whether it stays down.
      const event = await createUnverifiedEvent()
      const registration = await createRegistration(event.id)
      await payload.update({
        collection: 'events',
        id: event.id,
        data: { deletedAt: new Date().toISOString() },
        overrideAccess: true,
      })

      await expect(vote(registration, 'confirmed')).rejects.toMatchObject({
        status: 409,
        data: { code: 'feedback_closed' },
      })
    })
  })

  describe('community-feedback sync', () => {
    it('stores the Wilson score + tallies on the event as votes land', async () => {
      const event = await createUnverifiedEvent()
      const first = await createRegistration(event.id)
      const second = await createRegistration(event.id)

      await vote(first, 'confirmed')
      await vote(second, 'denied')

      const after = await reloadEvent(event.id)
      const feedback = readCommunityFeedback(after.systemMeta)
      expect(feedback).toMatchObject({ confirmations: 1, denials: 1 })
      expect(after.confidenceScore).toBeGreaterThan(0)
      expect(after.confidenceScore).toBeLessThan(1)
      expect(after.verificationStage).toBe('unverified')
    })

    it('flips to denied + draft at ≥5 denials with a low upper bound', async () => {
      const event = await createUnverifiedEvent()
      // Sequential on purpose: parallel creates contend on the event row
      // (fullness + feedback sync hooks) and can deadlock in Postgres.
      for (let i = 0; i < 5; i++) {
        const registration = await createRegistration(event.id)
        await vote(registration, 'denied')
      }

      const after = await reloadEvent(event.id)
      expect(after.verificationStage).toBe('denied')
      expect(after._status).toBe('draft')
      expect(readCommunityFeedback(after.systemMeta)).toMatchObject({
        confirmations: 0,
        denials: 5,
      })
    })

    it('keeps a mixed verdict published: 5 denials + 1 confirmation is not conclusive', async () => {
      const event = await createUnverifiedEvent()
      const confirmer = await createRegistration(event.id)
      await vote(confirmer, 'confirmed')
      for (let i = 0; i < 5; i++) {
        const registration = await createRegistration(event.id)
        await vote(registration, 'denied')
      }

      // wilson(1, 6).right ≈ 0.56 — the optimistic read still clears 0.5.
      const after = await reloadEvent(event.id)
      expect(after.verificationStage).toBe('unverified')
      expect(after._status).toBe('published')
    })

    it('a re-vote recounts rather than double-counts', async () => {
      const event = await createUnverifiedEvent()
      const registration = await createRegistration(event.id)

      await vote(registration, 'denied')
      await vote(registration, 'confirmed')

      const after = await reloadEvent(event.id)
      expect(readCommunityFeedback(after.systemMeta)).toMatchObject({
        confirmations: 1,
        denials: 0,
      })
    })

    it('counts a registrant once, however many times they registered', async () => {
      const event = await createUnverifiedEvent()
      const senderEmail = `repeat-${randomUUID().slice(0, 8)}@example.com`
      for (let i = 0; i < 2; i++) {
        await vote(await createRegistration(event.id, { senderEmail }), 'denied')
      }

      const after = await reloadEvent(event.id)
      expect(readCommunityFeedback(after.systemMeta)).toMatchObject({ denials: 1 })
    })

    /**
     * An anonymous registration carries no `user` — `senderEmail` is optional, and that column
     * is what `prepareUserSubmission` upserts the join from. Keying such a row on its own id
     * makes five of them five denials: enough to reach the threshold and unpublish the listing
     * with nobody identified behind it.
     */
    it('counts every unidentified registrant as one, not one each', async () => {
      const event = await createUnverifiedEvent()
      for (let i = 0; i < 5; i++) {
        await vote(await createRegistration(event.id, { senderEmail: null }), 'denied')
      }

      const after = await reloadEvent(event.id)
      expect(readCommunityFeedback(after.systemMeta)).toMatchObject({ denials: 1 })
      expect(after.verificationStage).toBe('unverified')
      expect(after._status).toBe('published')
    })

    describe('an event whose stored data fails a field validator (#842)', () => {
      /** The seed leaves `_status` and `verificationStage` alone, so the vote
       * gate is unaffected by it. */
      const seedInvalid = (eventId: number) => storeEventOverImageLimit(payload, eventId)
      const expectRefused = (eventId: number) =>
        expectEventWriteRefused(payload, eventId, { confidenceScore: 0.5 }, /Images/i)

      it('records the vote instead of rolling the visitor back', async () => {
        const event = await createUnverifiedEvent()
        const registration = await createRegistration(event.id)
        await seedInvalid(event.id)
        await expectRefused(event.id)

        // Before the fix this threw inside an unguarded afterChange hook, which
        // killed the visitor's transaction — the vote was lost behind "Could
        // not record your answer".
        await vote(registration, 'confirmed')

        const after = await reloadEvent(event.id)
        expect(readCommunityFeedback(after.systemMeta)).toMatchObject({
          confirmations: 1,
          denials: 0,
        })
      })

      it('still flips to denied + draft on the fifth denial', async () => {
        const event = await createUnverifiedEvent()
        await seedInvalid(event.id)
        await expectRefused(event.id)

        for (let i = 0; i < 5; i++) {
          const registration = await createRegistration(event.id)
          await vote(registration, 'denied')
        }

        const after = await reloadEvent(event.id)
        expect(after.verificationStage).toBe('denied')
        expect(after._status).toBe('draft')
      })
    })
  })

  describe('post-event follow-up job', () => {
    let sendEmail: ReturnType<typeof vi.spyOn>

    beforeEach(() => {
      sendEmail = vi.spyOn(payload, 'sendEmail').mockResolvedValue(undefined as never)
      sendEmail.mockClear()
    })

    const runJob = (runStart: Date) =>
      runTaskHandler(SendPostEventFollowUps, {
        payload,
        context: { now: runStart },
      })

    it('asks registrants of an elapsed unverified event exactly once', async () => {
      const event = await createUnverifiedEvent()
      const registration = await createRegistration(event.id, {
        startingAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      })
      // Capture the clock AFTER setup so createdAt/startingAt sit inside the window.
      const runStart = new Date()

      const first = await runJob(runStart)
      expect(first.sent).toBeGreaterThanOrEqual(1)

      const message = sendEmail.mock.calls.at(-1)?.[0] as {
        to: string
        from: string
        html: string
      }
      expect(message.html).toContain('/registrations/feedback?token=')
      // The recipient is a registrant, so this is registrant-facing mail and
      // carries the user-facing sender, not the manager one (#790). `sendFollowUp`
      // is unexported, so the job is the only seam its envelope is visible from.
      expect(message.to).toBe(registration.senderEmail)
      expect(message.from).toContain(USER_EMAIL_FROM)

      const after = (await payload.findByID({
        collection: 'user-submissions',
        id: registration.id,
        depth: 0,
        overrideAccess: true,
      })) as UserSubmission
      expect(after.followUpSentAt).toBeTruthy()

      sendEmail.mockClear()
      const second = await runJob(new Date())
      expect(second.sent).toBe(0)
      expect(sendEmail).not.toHaveBeenCalled()
    })

    /**
     * The sweep reads each registration on its own, so the class comes populated at that
     * read's locale — the one language the registrant chose, not the default. The ledger
     * row beside the send is a manager's to read, so it names the class by `label`.
     */
    it('names the class in the registrant’s language, and the ledger by its label', async () => {
      const event = await createUnverifiedEvent()
      await payload.update({
        collection: 'events',
        id: event.id,
        data: {
          languages: ['en', 'es'],
          titleTranslations: [
            { language: 'en', value: 'Lantern Sitting' },
            { language: 'es', value: 'Sesión del Farol' },
          ],
        },
        context: { skipVerifyHook: true },
        overrideAccess: true,
      })
      const registration = await createRegistration(event.id, {
        startingAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
        submissionData: [
          { field: 'name', value: 'Elena' },
          { field: 'locale', value: 'es' },
        ],
      })

      await runJob(new Date())

      const message = (sendEmail.mock.calls as [{ to: string; subject: string }][])
        .map(([sent]) => sent)
        .find((sent) => sent.to === registration.senderEmail)
      expect(message?.subject).toContain('Sesión del Farol')

      const after = (await payload.findByID({
        collection: 'user-submissions',
        id: registration.id,
        depth: 0,
        overrideAccess: true,
      })) as UserSubmission
      const activity = asLog(after.activityLog)
        .map((entry) => entry.cells.activity)
        .filter((cell): cell is string => typeof cell === 'string')
        .join(' | ')
      expect(activity).toContain('Lantern Sitting')
      expect(activity).not.toContain('Sesión del Farol')
    })

    it('skips registrations for verified events (nothing to ask yet)', async () => {
      const event = await testData.createEvent(payload, {
        manager: manager.id,
        _status: 'published',
      })
      const registration = await createRegistration(event.id, {
        startingAt: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString(),
      })
      const runStart = new Date()

      await runJob(runStart)

      const after = (await payload.findByID({
        collection: 'user-submissions',
        id: registration.id,
        depth: 0,
        overrideAccess: true,
      })) as UserSubmission
      // No send, and the ledger stays open for future follow-up types.
      expect(after.followUpSentAt ?? null).toBeNull()
    })

    it('skips a non-registration row carrying a past startingAt', async () => {
      // `startingAt` is registration-shaped by an admin `condition` only, so the column holds one
      // on any type — which is why `dueWhere` needs `activeRegistrationWhere` as the type filter.
      // A `subscribe` row naming an `event` and no form is the cheapest such row the collection
      // accepts: `needsForm` exempts that shape, which `spawnSubscribeFromRegistration` writes.
      const event = await createUnverifiedEvent()
      const elapsed = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
      const subscriber = await payload.create({
        collection: 'user-submissions',
        data: createData<'user-submissions'>({
          type: 'subscribe',
          event: event.id,
          senderEmail: `subscriber-${randomUUID().slice(0, 8)}@example.com`,
          startingAt: elapsed,
        }),
        overrideAccess: true,
      })
      // Due alongside it, so the sweep demonstrably reached this event.
      const registration = await createRegistration(event.id, { startingAt: elapsed })
      const runStart = new Date()

      await runJob(runStart)

      const recipients = sendEmail.mock.calls.map(
        (call: unknown[]) => (call[0] as { to: string }).to,
      )
      expect(recipients).toContain(registration.senderEmail)
      expect(recipients).not.toContain(subscriber.senderEmail)

      const after = (await payload.findByID({
        collection: 'user-submissions',
        id: subscriber.id,
        depth: 0,
        overrideAccess: true,
      })) as UserSubmission
      expect(after.followUpSentAt ?? null).toBeNull()
    })
  })
})
