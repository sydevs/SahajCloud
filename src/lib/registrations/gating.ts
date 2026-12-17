import type { EventRegistrationErrorCode } from '@/collections/Events/endpoints/responseTypes'
import { shouldFinish } from '@/lib/schedule/scheduleStatus'
import type { EventSchedule } from '@/types/schedule'

import { type EventFullnessInput, isEventFull } from './fullness'

/** The event fields the gate reads — structurally a subset of an Event doc. */
export interface RegistrationGateInput extends EventFullnessInput {
  inactive?: boolean | null
  schedule?: Partial<EventSchedule> | null
}

/** A refusal: the machine-readable `code`, human `message`, and HTTP `status`. */
export interface RegistrationGateRejection {
  code: EventRegistrationErrorCode
  message: string
  status: number
}

// All state-based refusals share 409 — the event's current state conflicts with
// registering. The widget keys off `code`, not the status.
const CONFLICT = 409

/**
 * Decide whether a registration for `event` must be refused, and why. Pure: the caller
 * supplies a live `registrationCount` and `now`. Returns the first applicable rejection,
 * or `null` when registration is open.
 *
 * Order is deliberate — the most terminal, mode-level reason wins: `external` mode (whose
 * registrations the native endpoint does not own), then ended, then started, then full.
 */
export function evaluateRegistrationGate(args: {
  event: RegistrationGateInput
  registrationCount: number
  now: Date
  /** The session the registration names, if it names one. */
  startingAt?: string | null
}): RegistrationGateRejection | null {
  const { event, registrationCount, now, startingAt } = args

  if (event.registrationMode === 'external') {
    return {
      code: 'external_registration',
      status: CONFLICT,
      message: 'This event is registered through an external service.',
    }
  }
  if (shouldFinish(event, now)) {
    return { code: 'event_ended', status: CONFLICT, message: 'This event has ended.' }
  }
  if (isStartedLimitedCourse(event.schedule, now)) {
    return {
      code: 'registration_closed',
      status: CONFLICT,
      message: 'Registration for this course has closed — it has already started.',
    }
  }
  // A past session would also earn its registrant the post-event feedback vote.
  if (startingAt && new Date(startingAt) < now) {
    return {
      code: 'registration_closed',
      status: CONFLICT,
      message: 'Registration for this session has closed — it has already started.',
    }
  }
  if (isEventFull(event, registrationCount)) {
    return { code: 'event_full', status: CONFLICT, message: 'This event is full.' }
  }
  return null
}

/**
 * A limited-run course — a recurring schedule with a defined end — that has already begun.
 * Registration binds to the whole run, so it closes at the first session (`firstDate` is a
 * stored UTC instant, so a plain instant comparison is timezone-correct). An open-ended
 * recurring class never closes, and an elapsed one-off is `shouldFinish`'s `event_ended`.
 */
function isStartedLimitedCourse(
  schedule: Partial<EventSchedule> | null | undefined,
  now: Date,
): boolean {
  if (!schedule?.recurrenceType) return false
  const hasEnding =
    (schedule.endingType === 'count' && schedule.count != null) ||
    (schedule.endingType === 'until' && schedule.untilDate != null)
  if (!hasEnding) return false
  if (!schedule.firstDate) return false
  return now >= new Date(schedule.firstDate)
}
