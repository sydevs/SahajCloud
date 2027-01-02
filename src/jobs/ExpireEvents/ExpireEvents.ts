import type { Payload, PayloadRequest, RequestContext, TaskConfig, Where } from 'payload'

import { revalidateAtlasSidebar } from '@/lib/atlasSidebar/cache'
import { appendLogEntry } from '@/lib/atomicWrites/appendLogEntry'
import { formatLongDate } from '@/lib/datetime'
import { updateEventBookkeeping } from '@/lib/events/updateEventWithoutValidation'
import {
  asNotificationLog,
  buildReminderEntry,
  hasReminderForStage,
} from '@/lib/eventVerification/log'
import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { addDays } from '@/lib/eventVerification/periods'
import { stageAction, transitionUnpublishes, unpublishDate } from '@/lib/eventVerification/stages'
import { resolveNextCheckAt } from '@/lib/eventVerification/watermark'
import {
  buildEventEmailDetails,
  buildEventListingProgress,
  buildManagerContacts,
  humanDurationSince,
  resolveRecipients,
  sendNotification,
  type ReminderPayload,
} from '@/lib/notifications'
import { managerEventName } from '@/lib/notifications/eventDetails'
import { shouldFinish } from '@/lib/schedule/scheduleStatus'
import type { TransitionWrite } from '@/lib/stateMachine/transition'
import { transition } from '@/lib/stateMachine/transition'
import type { Event } from '@/payload-types'
import { isQuotaError, MAIL_DAILY_SHARES } from '@/plugins/email'
import { capture } from '@/plugins/sentry/capture'

import { isEventVerificationEnabled } from './featureFlag'
import { reminderLinks } from './verifyUrl'

/**
 * The job's own name for the shared bookkeeping write. The rule it applies —
 * a derived-bookkeeping write must not re-validate stored data — and the
 * hazards it carries live on `updateEventBookkeeping` (#842).
 */
/**
 * This job's own allowance, narrower than the shared helper's ceiling. The type
 * is what keeps a fourth field out of a write that skips validation, so it
 * stays here rather than widening to every bookkeeping writer's fields.
 */
type BookkeepingData = Partial<Pick<Event, '_status' | 'nextCheckAt' | 'verificationStage'>>

async function updateBookkeeping(args: {
  payload: Payload
  req: PayloadRequest
  id: number
  data: BookkeepingData
  expect?: Where
  context?: RequestContext
}): Promise<boolean> {
  return updateEventBookkeeping(args)
}

/**
 * How a stage move lands here: as derived bookkeeping, not as a document save.
 *
 * A stage write must not re-validate the stored event, or a manager's
 * unrelated data problem would pin a listing on its stage forever (#842) —
 * which is why `transition` takes the write rather than making it.
 */
function bookkeepingWrite(payload: Payload, req: PayloadRequest, id: number): TransitionWrite {
  return ({ data, expect, context }) =>
    // The cast is where `transition`'s open patch meets this job's own narrow
    // allowance, which is what keeps a fourth field out of a write that skips
    // validation.
    updateBookkeeping({ payload, req, id, data: data as BookkeepingData, expect, context })
}

interface ExpireResult {
  /** Due events examined. */
  processed: number
  /** Marked `finished` (schedule ended, non-inactive). */
  finished: number
  /** Advanced one reminder stage. */
  advanced: number
  /** Soft-deleted — the `expired` grace terminal or the `finished` retention window. */
  trashed: number
  /** Individual reminders delivered. */
  remindersSent: number
  /** Due a reminder, and left for tomorrow's run by the budget or by a spent mail quota. */
  held: number
  /** Events whose processing threw. */
  failed: number
}

/**
 * Mark a due event `finished`: terminal, no email, its schedule run out (`should_finish?`).
 *
 * Leaves `_status` alone (#603) — it stays **published** so an old link keeps resolving, and
 * `webPath`/`webUrl` are publish-gated, so unpublishing is what would break one.
 * `notFinishedWhere` drops it from the public feeds instead.
 */
async function finishEvent(payload: Payload, req: PayloadRequest, event: Event): Promise<void> {
  await transition({
    payload,
    machine: EVENT_MACHINE,
    collection: 'events',
    id: event.id,
    from: event.verificationStage,
    to: 'finished',
    by: 'job:expireEvents',
    data: {
      // The watermark moves to the retention deadline, not null: `finished` is a dwell state,
      // and the event is trashed once that window elapses (the `finished` entry in `STAGES`).
      nextCheckAt: resolveNextCheckAt({
        stage: 'finished',
        schedule: event.schedule,
        inactive: event.inactive,
      }),
    },
    write: bookkeepingWrite(payload, req, event.id),
  })
}

/**
 * Soft-delete an event: trashing is setting `deletedAt` (`payload.delete` is a
 * hard delete). The one job write that needs no bypass of its own — `update.js`
 * already skips validation when `deletedAt` is set on a `trash` collection.
 */
async function trashEvent(
  payload: Payload,
  req: PayloadRequest,
  event: Event,
  now: Date,
): Promise<void> {
  await payload.update({
    collection: 'events',
    id: event.id,
    data: { deletedAt: now.toISOString() },
    context: { skipVerifyHook: true },
    overrideAccess: true,
    req,
  })
}

/**
 * Process one due event: the finished-check first, then the stage machine's action.
 *
 * A reminder stage sends only to recipients not already logged this cycle and persists each
 * send at once, so a crash resumes without duplicating. A partial fan-out leaves the stage
 * and its past `nextCheckAt` untouched, so the next run retries the missing recipients.
 */
async function processEvent(args: {
  payload: Payload
  req: PayloadRequest
  event: Event
  now: Date
  result: ExpireResult
}): Promise<void> {
  const { payload, req, event, now, result } = args
  const stage = event.verificationStage

  // Finished-check first — it supersedes every other action. Finishing is a transition
  // *into* `finished`, so it cannot apply to an event already there, and must not: such an
  // event is due because its retention window elapsed, and re-finishing it would push that
  // window out another 6 months every night, so it would never be trashed at all.
  if (stage !== 'finished' && shouldFinish(event, now)) {
    await finishEvent(payload, req, event)
    result.finished++
    return
  }

  const action = stageAction(stage)

  // Terminal: the expired grace period elapsed, or a finished event outlived
  // its retention window. No email either way. The doc is then excluded from
  // default queries but recoverable from the admin trash.
  if (action.kind === 'trash') {
    await trashEvent(payload, req, event, now)
    result.trashed++
    return
  }

  // Pre-adoption drift guard: nothing to do but re-arm the watermark from the
  // schedule, so a due event can't be re-examined every night forever.
  // Unreachable in practice — a due pre-adoption event has a run-out schedule,
  // which the finish-check above already claimed.
  if (action.kind === 'await-schedule') {
    await updateBookkeeping({
      payload,
      req,
      id: event.id,
      data: {
        nextCheckAt: resolveNextCheckAt({
          stage,
          schedule: event.schedule,
          inactive: event.inactive,
        }),
      },
    })
    return
  }

  // Still due, so tomorrow's run takes it first, and its next deadline counts from that send.
  if (result.remindersSent >= MAIL_DAILY_SHARES.reminders) {
    result.held++
    return
  }

  // Reminder stage. Dedup key = the current (from) stage. Whether advancing
  // unpublishes is derived from the stage it lands on — see the stage config.
  const unpublishes = transitionUnpublishes(stage)
  const { recipients, regionManager } = await resolveRecipients({
    payload,
    event,
    includeRegion: action.includeRegion,
    req,
  })

  // Key event facts for the summary table — same for every recipient.
  const details = await buildEventEmailDetails({ payload, event, req })

  // How complete the listing is (#611), computed fresh from the event already loaded rather
  // than read off the stored `qualityOpenCount`: a count can neither name what to fix nor say
  // what is already done. The same for every recipient, so built once rather than per send.
  // `null` when the listing wasn't checked at all.
  const listingProgress = (await buildEventListingProgress({ event, req, now })) ?? undefined

  // The cycle's entries as this run knows them: what was stored when it
  // started, plus what it has sent since. It feeds the per-stage dedup below
  // and is never written back — the column is appended to, not replaced.
  const known = asNotificationLog(event.activityLog)

  // The watermark is the next stage's own deadline capped by the schedule's end, so an event
  // that runs out mid-cycle is finished the day after its last occurrence rather than waiting
  // for the next reminder.
  const nextCheckAtIso = resolveNextCheckAt({
    stage: action.nextStage,
    stageDeadline: addDays(now, action.offsetDays),
    schedule: event.schedule,
    inactive: event.inactive,
    status: unpublishes ? 'draft' : event._status,
  })
  // Shared across recipients, so built once: every reminder shows the same absolute date, and
  // region-manager emails carry the event manager's contacts so they can follow up.
  const deadline = formatLongDate(unpublishDate(stage, now).toISOString())
  const verifiedAt = known.find((entry) => entry.kind === 'verification')?.at
  const sinceLastVerified = verifiedAt ? humanDurationSince(verifiedAt, now) : 'some time'
  // Public map link, but only while the event stays published: the in-memory
  // event still reads `published` during the unpublishing (expired) transition,
  // so suppress the link there — the page is about to disappear.
  const eventUrl = unpublishes ? null : (event.webUrl ?? null)
  const eventManagerCard =
    typeof event.manager === 'object' && event.manager
      ? buildManagerContacts(event.manager)
      : undefined

  let allDelivered = true

  for (const recipient of recipients) {
    if (hasReminderForStage(known, stage, recipient.manager.id)) continue

    const eventTitle = managerEventName(event)
    const links = await reminderLinks({
      event: { id: event.id, title: eventTitle },
      eventUrl,
      managerId: recipient.manager.id,
      now,
      role: recipient.role,
      secret: payload.secret,
    })
    const reminder: ReminderPayload = {
      eventTitle,
      level: action.level,
      audience: recipient.role,
      ...links,
      details,
      listingProgress,
      eventManager: recipient.role === 'region' ? eventManagerCard : undefined,
      // The region manager's own copy replies nowhere: they are the contact.
      regionManager: recipient.role === 'manager' ? (regionManager ?? undefined) : undefined,
      deadline,
      sinceLastVerified,
      regionName: recipient.regionName,
    }

    const delivered = await sendNotification({ client: payload, recipient, reminder })
    if (!delivered) {
      allDelivered = false
      continue
    }

    // Persist the log entry immediately — it's the exactly-once marker, so a
    // crash mid-fan-out resumes by sending only the still-missing recipients.
    // Appended in the database rather than written back from the copy read
    // above, so a manager verifying mid-run keeps the entry their verify wrote.
    const entry = buildReminderEntry({
      stage,
      level: action.level,
      role: recipient.role,
      region: recipient.regionName,
      manager: {
        id: recipient.manager.id,
        name: recipient.manager.name || recipient.destination,
      },
      channel: recipient.channel,
      destination: recipient.destination,
      at: now.toISOString(),
    })
    await appendLogEntry({ payload, collection: 'events', id: event.id, entry, req })
    known.push(entry)
    result.remindersSent++
  }

  // Advance only once every recipient is logged; otherwise leave the stage and its past
  // `nextCheckAt` so the next run retries the un-logged ones. A stage that cannot reach a
  // recipient must not age the event: managers are an auth collection, so the only
  // non-delivery is a transport outage, which self-heals on the next daily run.
  if (allDelivered) {
    const advanced = await transition({
      payload,
      machine: EVENT_MACHINE,
      collection: 'events',
      id: event.id,
      from: stage,
      to: action.nextStage,
      by: 'job:expireEvents',
      data: {
        nextCheckAt: nextCheckAtIso,
        ...(unpublishes ? { _status: 'draft' } : {}),
      },
      // ⚠ **Only while the event is still on the stage this run read.** A manager verifying
      // during the fan-out moves it to `verified` with a watermark of their own, and writing
      // this stage over that reverts the verification — on the `urgent` step, by unpublishing
      // a listing somebody has just vouched for.
      expect: { nextCheckAt: { equals: event.nextCheckAt } },
      write: bookkeepingWrite(payload, req, event.id),
    })
    if (advanced) result.advanced++
  }
}

/**
 * Every event whose watermark has come due, with that watermark, in one query.
 *
 * Read-only and taken up front, because processing mutates the very column being filtered on:
 * a live paginated walk would shift rows between pages. `pagination: false` is safe because of
 * the watermark — only rows with work to do sit in the past, so the day's work bounds it.
 */
async function dueEvents(
  payload: Payload,
  req: PayloadRequest,
  now: Date,
): Promise<{ id: number; dueSince: string }[]> {
  const { docs } = await payload.find({
    collection: 'events',
    where: { nextCheckAt: { less_than_equal: now.toISOString() } },
    depth: 0,
    // `nextCheckAt` rides along because the per-event `catch` reports it, and the event
    // itself may be exactly what failed to load.
    select: { nextCheckAt: true },
    // Longest due first, so a class the budget held goes ahead of tonight's.
    sort: 'nextCheckAt',
    pagination: false,
    overrideAccess: true,
    req,
  })
  // The `where` above is `less_than_equal`, which no NULL satisfies, so every
  // row here carries a watermark whatever the column's type says.
  return docs.map((doc) => ({ id: doc.id, dueSince: doc.nextCheckAt as string }))
}

/**
 * Daily verification sweep: one query, `nextCheckAt <= now`, and the stage machine
 * (`@/lib/eventVerification/stages`) ages an event along
 * `verified → reminded → escalated → urgent → expired`, marks one `finished` when its schedule
 * runs out, and trashes it after retention. Single-threaded on `nightly`, so it cannot race.
 *
 * **Why one query.** `nextCheckAt` is a watermark: anything not actionable is future-dated or
 * null, so only work genuinely due sits in the past of that index — sweeping
 * `schedule.lastDate < now` would rescan every event that ever ended, nightly. Finishing leaves
 * the event published (#603); the feeds filter `schedule.lastDate` on read, so never lag.
 */
export const ExpireEvents: TaskConfig<'expireEvents'> = {
  slug: 'expireEvents',
  label: 'Expire Events',
  retries: 1,
  concurrency: {
    key: () => 'expireEvents',
    exclusive: true,
  },
  outputSchema: [
    { name: 'processed', type: 'number', required: true },
    { name: 'finished', type: 'number', required: true },
    { name: 'advanced', type: 'number', required: true },
    { name: 'trashed', type: 'number', required: true },
    { name: 'remindersSent', type: 'number', required: true },
    { name: 'held', type: 'number', required: true },
    { name: 'failed', type: 'number', required: true },
  ],
  schedule: [
    {
      cron: '0 2 * * *', // daily at 02:00 UTC
      queue: 'nightly',
    },
  ],
  handler: async ({ req }) => {
    const payload = req.payload
    const now = new Date()
    const result: ExpireResult = {
      processed: 0,
      finished: 0,
      advanced: 0,
      trashed: 0,
      remindersSent: 0,
      held: 0,
      failed: 0,
    }

    if (!isEventVerificationEnabled()) {
      req.payload.logger.info({ msg: 'ExpireEvents: disabled by EVENT_VERIFICATION_ENABLED' })
      return { output: result }
    }

    const due = await dueEvents(payload, req, now)

    req.payload.logger.info({ msg: 'ExpireEvents: starting', due: due.length })

    for (const { id, dueSince } of due) {
      result.processed++
      try {
        const event = await payload.findByID({
          collection: 'events',
          id,
          depth: 1,
          // Exclude-mode select (any `false` switches the whole select to exclude —
          // `getSelectMode`), so every other field still loads. The virtual `qualityReport` is
          // the one field this job never reads, and an unselected field returns before its
          // `afterRead` runs (`stripUnselectedFields`), so `buildEventListingProgress` builds it.
          select: { qualityReport: false },
          overrideAccess: true,
          req,
        })
        await processEvent({ payload, req, event, now, result })
      } catch (error) {
        result.failed++
        // Every later send would be refused too, and the adapter has reported this one.
        // The rest are tomorrow's, longest due first, as the budget's are.
        if (isQuotaError(error)) {
          result.held += due.length - result.processed
          break
        }
        capture({
          error,
          message: 'ExpireEvents: per-event failure — continuing',
          extra: { eventId: id, dueSince },
          // The id as a TAG as well, because Sentry indexes tags and not
          // extras: filtering this issue by one event is what tells a nightly
          // repeat from a one-off. Deriving that here cannot work — a stale
          // import is armed at a watermark years past on its first examination.
          tags: { 'expire_events.event_id': String(id) },
          logger: req.payload.logger,
        })
      }
    }

    // The run mutates many events (advance/unpublish/trash); refresh the Atlas
    // manager sidebars once at the end rather than per-event.
    revalidateAtlasSidebar()

    req.payload.logger.info({ msg: 'ExpireEvents complete', ...result })
    return { output: result }
  },
}
