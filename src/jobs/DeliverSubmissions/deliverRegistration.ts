import type { DeliveryContext, DeliveryOutcome } from './types'

import {
  readSubmissionValue,
  registrationAnswers,
} from '@/collections/UserSubmissions/submissionData'
import { asLog, hasLogEntryType } from '@/fields'
import { notificationFrequency } from '@/lib/notifications/preferences'
import { managerDisplayName, pickChannel } from '@/lib/notifications/recipients'
import { loadRegistrantContext } from '@/lib/notifications/registrantContext'
import { sendRegistrationConfirmation } from '@/lib/notifications/sendRegistrationConfirmation'
import { sendRegistrationNotification } from '@/lib/notifications/sendRegistrationNotification'
import { REGISTRATION_UPDATE_LOG_TYPE } from '@/lib/registrations/activityLog'
import { relationId } from '@/lib/utilities/relationId'
import type { Event } from '@/payload-types'
import { asTrustedReq } from '@/plugins/usage/hooks'

/**
 * Deliver a registration: the registrant's confirmation, then the manager's notification.
 *
 * Queued rather than sent inside the 201: that buys retries and an activity-log entry
 * per attempt, instead of losing a confirmation to a mail hiccup.
 *
 * **The two sends are independent, and the outcome is the confirmation's.** A manager
 * notification that fails must not make the registrant's confirmation arrive twice on
 * retry, so the notification is best-effort and logged while only the confirmation
 * decides whether the delivery is retried. That asymmetry is deliberate: one of the two
 * emails goes to somebody who is waiting for it.
 */
export async function deliverRegistration({
  req,
  submission,
}: DeliveryContext): Promise<DeliveryOutcome> {
  const email = submission.senderEmail?.trim()
  const eventId = relationId(submission.event)

  if (!email || eventId == null) {
    return {
      ok: false,
      detail: 'A registration needs both an email address and an event.',
      retryable: false,
    }
  }

  const registrantName = readSubmissionValue(submission.submissionData, 'name') ?? email

  try {
    const context = await loadRegistrantContext(req, submission)
    if (!context) {
      // The event was deleted between the registration and this run. Nothing to
      // confirm, and no retry will bring it back.
      return { ok: false, detail: `Event ${eventId} no longer exists.`, retryable: false }
    }

    await sendRegistrationConfirmation({
      payload: req.payload,
      ...context,
      registrantName,
      registrantEmail: email,
      // The stable id, so a re-send updates the registrant's calendar entry
      // rather than adding a second one.
      registrationUuid: submission.uuid,
      req,
    })

    // Catches its own failures, so it cannot turn a sent confirmation into a retry.
    await notifyManager({
      req,
      submission,
      event: context.event,
      registrantName,
      registrantEmail: email,
    })

    return { ok: true, sentTo: email }
  } catch (error) {
    return {
      ok: false,
      detail: error instanceof Error ? error.message : String(error),
      retryable: true,
    }
  }
}

/**
 * Tell the event's manager that somebody registered, or changed a registration
 * they already held. Best-effort, for the reason in this module's docblock.
 *
 * Only the `Immediate` cadence delivers here; a summary cadence belongs to the
 * digest run, and `Never` sends nothing.
 */
async function notifyManager(args: {
  req: DeliveryContext['req']
  submission: DeliveryContext['submission']
  event: Event
  registrantName: string
  registrantEmail: string
}): Promise<void> {
  const { req, submission, event, registrantName, registrantEmail } = args

  try {
    const managerId = relationId(event.manager)
    const manager = managerId
      ? await req.payload
          .findByID({
            collection: 'managers',
            id: managerId,
            depth: 0,
            overrideAccess: true,
            req: asTrustedReq(req),
          })
          .catch(() => null)
      : null

    if (!manager) return
    if (
      notificationFrequency(manager.notificationPreferences, 'event_registration') !== 'Immediate'
    )
      return
    const { channel, destination } = pickChannel(manager, 'event_registration')
    if (!destination) return

    await sendRegistrationNotification({
      payload: req.payload,
      recipient: { channel, destination, managerId: manager.id, name: managerDisplayName(manager) },
      event,
      registrantName,
      registrantEmail,
      startingAt: submission.startingAt,
      timeZone: submission.startingAt_tz || event.schedule?.firstDate_tz || 'UTC',
      answers: registrationAnswers(submission.submissionData),
      // The merge puts the row back to `pending` and re-queues this delivery, so the
      // entry read here is seconds old — inside the log's cap. ⚠ **Not the `delivery`
      // entry**: `DeliverSubmissions` logs one per *attempt*, failures included, so a
      // retried first signup carries one and would be announced as an update.

      // shortcut: this answers "was the row folded into", not "was this manager told",
      // so a recipient switched from `Never` to `Immediate` between two signups reads
      // "Updated" for their first notice. Upgrade when a manager notice logs its own
      // entry to read back.
      isUpdate: hasLogEntryType(asLog(submission.activityLog), REGISTRATION_UPDATE_LOG_TYPE),
    })
  } catch (error) {
    req.payload.logger.error({
      msg: 'deliverRegistration: manager notification failed; the confirmation still went out',
      submissionId: submission.id,
      eventId: event.id,
      error: error instanceof Error ? error.message : String(error),
    })
  }
}
