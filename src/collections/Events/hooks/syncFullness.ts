import type { CollectionBeforeChangeHook } from 'payload'

import { countActiveRegistrations, isEventFull } from '@/lib/registrations/fullness'

/**
 * Keep the denormalized `registrationsFull` flag correct when a manager edits an event's
 * capacity — the input registration create/delete does not cover
 * (`syncEventRegistrationsFull` keeps the flag in step with the count):
 *
 * - A non-atlas or blank-limit (unlimited) event can never be full → clear it, no query.
 * - A brand-new event has no registrations yet → derive from a count of 0.
 * - Otherwise recompute from a live count, but only when the capacity changed, so a system
 *   write of `registrationsFull` itself does not recurse into a count.
 *
 * `'field' in data` rather than `??` tells a cleared limit (`null`) from an untouched one.
 */
export const syncEventFullness: CollectionBeforeChangeHook = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  const registrationMode =
    'registrationMode' in data ? data.registrationMode : originalDoc?.registrationMode
  const registrationLimit =
    'registrationLimit' in data ? data.registrationLimit : originalDoc?.registrationLimit
  const capacity = { registrationMode, registrationLimit }

  // Can never be full — no count needed.
  if (registrationMode !== 'sahaj-atlas' || registrationLimit == null) {
    data.registrationsFull = false
    return data
  }

  // No registrations exist yet on a create.
  if (operation === 'create' || originalDoc?.id == null) {
    data.registrationsFull = isEventFull(capacity, 0)
    return data
  }

  // Only pay for a count when the capacity actually changed.
  const capacityChanged =
    registrationMode !== originalDoc?.registrationMode ||
    registrationLimit !== originalDoc?.registrationLimit
  if (!capacityChanged) return data

  const { totalDocs } = await countActiveRegistrations({
    payload: req.payload,
    eventId: originalDoc.id as number,
    req,
  })
  data.registrationsFull = isEventFull(capacity, totalDocs)
  return data
}
