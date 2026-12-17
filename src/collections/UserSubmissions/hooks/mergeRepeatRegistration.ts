import type { CollectionAfterChangeHook, PayloadRequest, Where } from 'payload'

import type { LogEntry } from '@/fields'
import { appendLogEntry } from '@/lib/atomicWrites/appendLogEntry'
import { isActiveRegistration } from '@/lib/registrations/active'
import { REGISTRATION_UPDATE_LOG_TYPE } from '@/lib/registrations/activityLog'
import { can } from '@/lib/stateMachine/machine'
import { transition } from '@/lib/stateMachine/transition'
import { normalizeEmail } from '@/lib/users/upsertUserByEmail'
import { relationId } from '@/lib/utilities/relationId'
import type { UserSubmission } from '@/payload-types'
import { capture } from '@/plugins/sentry/capture'
import { asTrustedReq } from '@/plugins/usage/hooks'

import { SUBMISSION_MACHINE } from '../machine'
import { STATUS_LABELS, SUBMISSION_STATUSES } from '../statuses'

/**
 * afterChange (create): a registrant signing up again for an event they are
 * already registered for updates that registration instead of adding a second.
 *
 * ⚠ **The create runs to completion first, on purpose.** Payload cannot turn a
 * create into an update, and every refusal a public signup owes — the write
 * guard, `gateRegistration`, the `submissionData` allow-list — lives on the
 * create path alone. The fold-in and delete then run in its transaction.
 *
 * ⚠ **Listed first in `afterChange`**, because every hook after it must act on
 * the surviving row.
 */
export const mergeRepeatRegistration: CollectionAfterChangeHook = async ({
  data,
  doc,
  operation,
  req,
}) => {
  if (operation !== 'create' || data.type !== 'registration') return doc
  // A manager's own write, or an import, is deliberate — as for the gate.
  if (req.user?.collection !== 'clients') return doc

  // ⚠ **Every input here comes from `data`, never from `doc`.** `doc` is the
  // `afterRead` projection, and a create's `select` is a query parameter no gate
  // polices, so `POST …?select[id]=true` empties `doc` of `type`, `event` and
  // `user` — switching this hook off for any guard that reads them there.

  // Same input as `gateRegistration`, which judges `data` and has already waived
  // `event_full` for the seat this fold-in keeps: read anything else and the
  // waiver is granted and never paid for. `doc.id` is the one safe exception,
  // since Payload returns the new row's id whatever the projection asks for.
  const eventId = relationId(data.event)
  const userId = relationId(data.user)
  if (eventId == null || userId == null) return doc

  const trusted = asTrustedReq(req)
  const existing = await findRepeatRegistration(
    trusted,
    eventId,
    { user: { equals: userId } },
    doc.id,
  )
  if (!existing) return doc

  // ⚠ **The muted line states the previous status and nothing a caller wrote.**
  // The stored answers are the sender's, and the sender is whoever held the key,
  // so a name rendered from them is the forged history `logField`'s own write
  // lock refuses. `status` is a server-set enum, so it is safe to show.
  const now = new Date().toISOString()
  // Which key submitted the update. Recorded rather than written to the row's
  // own `client`: see the update below.
  const submittedVia = (data.client ?? null) as number | null
  const entry: LogEntry = {
    at: now,
    type: REGISTRATION_UPDATE_LOG_TYPE,
    key: now,
    cells: {
      activity: {
        text: 'Registered again — details updated',
        sub: `Previously ${STATUS_LABELS[existing.status]}`,
      },
    },
    replaced: {
      status: existing.status,
      screeningResult: existing.screeningResult ?? null,
      startingAt: existing.startingAt ?? null,
      submissionData: existing.submissionData ?? [],
    },
    submittedVia,
  }

  let updated!: UserSubmission
  await transition({
    payload: req.payload,
    machine: SUBMISSION_MACHINE,
    collection: 'user-submissions',
    id: existing.id,
    from: existing.status,
    to: 'pending',
    by: 'repeat-signup',
    // ⚠ **`client` is deliberately not among these.** It is the key the row is
    // attributed to, and the branding `DeliverSubmissions` mails from, so under
    // this update's `overrideAccess` the caller's own key would re-attribute
    // another organisation's registrant. The row keeps the key it arrived on.
    data: {
      // Without the array rows' ids, which belong to the row being deleted.
      submissionData: ((data.submissionData ?? []) as { field: string; value: string }[]).map(
        ({ field, value }) => ({ field, value }),
      ),
      startingAt: data.startingAt ?? null,
      startingAt_tz: data.startingAt_tz,
      // `ScreenSubmissions` skips a row that already carries a verdict. The
      // generated type omits the column's `null` (src/collections/AGENTS.md).
      screeningResult: null as unknown as UserSubmission['screeningResult'],
    },
    // ⚠ **By id, because the caller reads the row back.** The claim form
    // answers whether a write landed, not what it wrote, and this hook runs
    // inside the create's own transaction — there is no window for another
    // writer to race it.
    write: async ({ data: patch, context }) => {
      updated = (await req.payload.update({
        collection: 'user-submissions',
        id: existing.id,
        data: patch as never,
        depth: 0,
        overrideAccess: true,
        context: { ...context, skipWriteGuard: true },
        req: trusted,
      })) as UserSubmission
      return true
    },
  })
  // Appended rather than written back from `existing`: this hook runs inside
  // the create's transaction, and the row it logs on is one other writers are
  // also appending to.
  await appendLogEntry({
    payload: req.payload,
    collection: 'user-submissions',
    id: existing.id,
    entry,
    req: trusted,
  })

  await req.payload.delete({
    collection: 'user-submissions',
    id: doc.id,
    overrideAccess: true,
    context: { skipWriteGuard: true },
    req: trusted,
  })

  // ⚠ **The sender's address is never verified**, so a signup naming someone
  // else's address reaches their row: a client key can replace a registrant's
  // answers and session and have a fresh confirmation mailed to them. The
  // collection keeps no versions, so the log entry above is the only record.
  if (existing.status === 'accepted') {
    reportOverwrittenConfirmation(req, { eventId, submissionId: existing.id, submittedVia })
  }

  // ⚠ **`id` and `uuid` only, never the surviving row's timestamps.** Those two
  // are the published contract (`docs/rules/api-clients.md`); the `uuid` keys the
  // registrant's calendar entry, so a re-sent confirmation moves it. Echoing
  // `createdAt` answered "is this address registered for this event?" instead.

  // ⚠ **That narrows the oracle rather than closing it.** `id` is a Postgres
  // serial and this is the surviving row's, so a caller holding the id of a signup
  // it made can still tell a lower one from a fresh one; the created row's id is
  // no alternative, being deleted. `docs/rules/api-clients.md` says what remains.
  const { id, uuid } = updated
  return { ...doc, id, uuid, status: 'pending' }
}

/**
 * Report that a repeat signup replaced a confirmed registration. ⚠ **The log
 * entry is not durable**: an append keeps the most recent `DEFAULT_LOG_LIMIT`
 * entries, so that many further signups for one address and event roll out the
 * one whose `replaced` holds the status, session, answers and verdict to restore.
 */
function reportOverwrittenConfirmation(
  req: PayloadRequest,
  extra: { eventId: number; submissionId: number; submittedVia: number | null },
) {
  // Fingerprinted on the row, so repeats against one registration group into one
  // issue — the recurrence is the signal, a registrant correcting their own
  // details doing it once or twice. An issue past `DEFAULT_LOG_LIMIT` events has
  // nothing left to restore. Mute Sentry-side (`docs/rules/api-clients.md`).
  capture({
    message: 'mergeRepeatRegistration: a repeat signup replaced a confirmed registration',
    extra,
    fingerprint: ['mergeRepeatRegistration', String(extra.submissionId)],
    logger: req.payload.logger,
  })
}

/**
 * The statuses a repeat signup may fold into, read off the move table the guard
 * refuses on, so the two cannot name different sets. `spam` and `rejected` are
 * absent there: each is a verdict on that row, which a fresh signup must neither
 * hide behind nor overturn.
 */
const MERGEABLE_STATUSES: readonly UserSubmission['status'][] = SUBMISSION_STATUSES.filter(
  (status) => can(SUBMISSION_MACHINE, status, 'pending', 'repeat-signup'),
)

/**
 * The registration a repeat signup from this sender updates.
 *
 * ⚠ **An active row outranks a newer inactive one**, rather than newest
 * winning outright. A sender can hold both — legacy duplicates exist, and a
 * `failed` row is left standing beside the seat it never confirmed — and the
 * seat is the row to fold into: it keeps the sender on one active
 * registration, and it is what `gateRegistration` waives `event_full` for.
 * Taking the newest instead merged into the dead row, which left the active one
 * untouched and the event one seat over its limit.
 */
export async function findRepeatRegistration(
  req: PayloadRequest,
  eventId: number,
  sender: Where,
  excludeId?: number,
) {
  const { docs } = await req.payload.find({
    collection: 'user-submissions',
    where: {
      and: [
        { type: { equals: 'registration' } },
        { event: { equals: eventId } },
        // ⚠ **`accepted` is among them, though the address is never verified**
        // (#1093). Leaving it out would put a confirmed registrant's own repeat
        // signup on a second row, a second seat and a second confirmation — the
        // defect this hook fixes. `reportOverwrittenConfirmation` answers it instead.
        { status: { in: [...MERGEABLE_STATUSES] } },
        sender,
        ...(excludeId != null ? [{ id: { not_equals: excludeId } }] : []),
      ],
    },
    sort: '-createdAt',
    depth: 0,
    // Unbounded on purpose: one sender's rows for one event, which is a
    // handful even where a legacy duplicate survives. A cap here would be the
    // number above which the active row stops being found.
    pagination: false,
    select: {
      screeningResult: true,
      startingAt: true,
      status: true,
      submissionData: true,
      type: true,
    },
    overrideAccess: true,
    req,
  })
  return docs.find(isActiveRegistration) ?? docs[0] ?? null
}

/** The sender, by an address the create has not yet resolved to a `users` row. */
export const senderByEmail = (email: string): Where => ({
  'user.email': { equals: normalizeEmail(email) },
})
