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
import { remindersSilenced, resolveNextCheckAt } from '@/lib/eventVerification/watermark'
import {
  buildEventEmailDetails,
  buildEventListingProgress,
  buildManagerContacts,
  humanDurationSince,
  resolveRecipients,
  sendNotification,
  type ReminderPayload,
} from '@/lib/notifications'
import { shouldFinish } from '@/lib/schedule/scheduleStatus'
import type { TransitionWrite } from '@/lib/stateMachine/transition'
import { transition } from '@/lib/stateMachine/transition'
import type { Event } from '@/payload-types'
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
  /** Events whose processing threw. */
  failed: number
}

/**
 * Mark a due event `finished` (terminal, no email). Atlas's `should_finish?` —
 * its schedule ran out and it isn't inactive.
 *
 * Deliberately leaves `_status` alone (#603): a finished event stays
 * **published** so its Atlas page keeps resolving for a late seeker following an
 * old link (and `webPath` / `webUrl` are publish-gated, so unpublishing is
 * exactly what would break those links). It drops out of the public *feeds*
 * instead, via `notFinishedWhere`. Only the unverified ladder unpublishes.
 *
 * The watermark moves to the retention deadline rather than null: `finished` is
 * a dwell state, not the end of the line — the event is trashed once its
 * retention window elapses (see the `finished` entry in `STAGES`).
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
 * Process one due event: the finished-check first, then the action the stage
 * machine assigns to its stage.
 *
 * For a reminder stage, sends only to recipients not already logged for that
 * stage this cycle, persisting each successful send immediately (so a crash
 * resumes without duplicating), and advances the stage only once every
 * recipient is logged. A partial fan-out leaves the stage + (past)
 * `nextCheckAt` untouched so the next run retries the missing recipients.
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

  // Finished-check first — it supersedes every other action. Finishing is a
  // transition *into* `finished`, so it can't apply to an event already there —
  // and mustn't: such an event is due precisely because its retention window
  // elapsed, so re-finishing it would push that window out another 6 months,
  // every night, and it would never be trashed at all.
  if (stage !== 'finished' && shouldFinish(event, now)) {
    await finishEvent(payload, req, event)
    result.finished++
    return
  }

  const action = stageAction(stage)

  // A class its manager has hidden is nobody's to chase (#1120 decision 3). The
  // watermark rule already leaves such a row out of the due query from its next
  // save on; this answers the rows written before that rule existed, by writing
  // the watermark the rule now gives them.
  //
  // shortcut: a backfill in the run rather than a migration, because the rows
  // clear themselves one run each; delete it once no row predates #1121.
  if (remindersSilenced({ stage, status: event._status })) {
    await updateBookkeeping({
      payload,
      req,
      id: event.id,
      data: {
        nextCheckAt: resolveNextCheckAt({
          stage,
          schedule: event.schedule,
          inactive: event.inactive,
          status: event._status,
        }),
      },
    })
    return
  }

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

  // How complete the listing is (#611), computed fresh from the event we
  // already loaded rather than read off the stored `qualityOpenCount` — a count
  // can neither name what to fix nor say what's already done. Also same for
  // every recipient, so it's built once here rather than per send; the reminder
  // ladder itself is untouched, so adding this can't perturb the per-stage
  // dedup below. `null` when the listing wasn't checked at all.
  const listingProgress = (await buildEventListingProgress({ event, req, now })) ?? undefined

  // The cycle's entries as this run knows them: what was stored when it
  // started, plus what it has sent since. It feeds the per-stage dedup below
  // and is never written back — the column is appended to, not replaced.
  const known = asNotificationLog(event.activityLog)

  // Shared across recipients: the absolute date this event is (or was)
  // unpublished — every reminder shows the same date; how long it's gone
  // unverified (for the expired notice); and the event manager's contacts,
  // included in region-manager emails so they can follow up.
  //
  // The watermark is the next stage's own deadline capped by the schedule's
  // end, so an event that runs out mid-cycle is finished the day after its
  // last occurrence rather than waiting for the next reminder.
  const nextCheckAtIso = resolveNextCheckAt({
    stage: action.nextStage,
    stageDeadline: addDays(now, action.offsetDays),
    schedule: event.schedule,
    inactive: event.inactive,
    status: unpublishes ? 'draft' : event._status,
  })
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

    const eventTitle = typeof event.title === 'string' ? event.title : `Event #${event.id}`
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

  // Advance only once every recipient is logged; otherwise leave the stage +
  // past nextCheckAt so the next run retries the un-logged recipients. This is
  // deliberately block-until-delivered: a stage that can't reach a recipient
  // won't age the event further. Managers are an auth collection (email always
  // present), so the only non-delivery is a transient transport outage, which
  // self-heals on the next daily run rather than silently skipping a reminder.
  //
  // ⚠ **Only while the event is still on the stage this run read.** A manager
  // verifying during the fan-out moves it to `verified` with a watermark of
  // their own, and writing this stage over that reverts the verification — on
  // the `urgent` step, by unpublishing a listing somebody has just vouched for.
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
      expect: { nextCheckAt: { equals: event.nextCheckAt } },
      write: bookkeepingWrite(payload, req, event.id),
    })
    if (advanced) result.advanced++
  }
}

/**
 * Every event whose watermark has come due, with that watermark, in one query.
 *
 * Read-only and taken up front, because processing mutates the very column
 * being filtered on — a live paginated walk would shift rows between pages.
 * `pagination: false` is safe precisely because of the watermark: only rows
 * with something to do sit in the past, so this result set is bounded by the
 * day's work rather than by the size of the table.
 *
 * `nextCheckAt` rides along because the per-event `catch` reports it, and the
 * event itself may be exactly what failed to load.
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
    select: { nextCheckAt: true },
    pagination: false,
    overrideAccess: true,
    req,
  })
  // The `where` above is `less_than_equal`, which no NULL satisfies, so every
  // row here carries a watermark whatever the column's type says.
  return docs.map((doc) => ({ id: doc.id, dueSince: doc.nextCheckAt as string }))
}

/**
 * Daily verification sweep. Every lifecycle transition an event can make is
 * driven by one query — `nextCheckAt <= now` — and decided by the stage machine
 * (`@/lib/eventVerification/stages`): ages a managed event one step along
 * `verified → reminded → escalated → urgent → expired` (then trashes it), marks
 * any event `finished` when its schedule has run out, and trashes a finished
 * event once its retention window elapses. Single-threaded on the `nightly`
 * queue so the read-advance is race-free.
 *
 * **Why one query.** `nextCheckAt` is a watermark: every event that isn't
 * actionable is future-dated or null, so the index range in the past holds only
 * work that is genuinely due, however large the table grows. Expressing a
 * transition any other way — e.g. sweeping `schedule.lastDate < now` for
 * run-out pre-adoption events — means scanning every event that ever ended, on
 * every run, forever. `resolveNextCheckAt` is where each stage's watermark is
 * defined, and it is the reason the pre-adoption stages need no sweep of their
 * own.
 *
 * Only the **unverified** ladder unpublishes. Finishing leaves the event
 * published and simply drops it from the public feeds (#603), so this sweep no
 * longer decides whether a finished event is publicly visible — it only records
 * the stage. The feeds filter on `schedule.lastDate` on every read, which is why
 * they don't lag behind this job the way the stage does.
 *
 * Manual trigger: `pnpm payload jobs:run --queue nightly`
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
          // Exclude-mode select (any `false` switches the whole select to
          // exclude — `getSelectMode`), so every other field still loads. The
          // virtual `qualityReport` is the one field this job never reads, and
          // an unselected field returns before its `afterRead` runs
          // (`stripUnselectedFields`), so the report isn't built here at all.
          // It's built once, explicitly, by `buildEventListingProgress` below.
          select: { qualityReport: false },
          overrideAccess: true,
          req,
        })
        await processEvent({ payload, req, event, now, result })
      } catch (error) {
        result.failed++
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
