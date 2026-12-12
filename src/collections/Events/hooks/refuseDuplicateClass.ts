/**
 * Refuses a class that repeats one the Atlas already lists: same type, same
 * region, same local start time, same place — the street for a class with a
 * hall, the join link for an online one — and the same schedule, down to the
 * date a one-off falls on and the cadence a repeat keeps.
 *
 * Only a change to that identity is checked on update, so a class that already
 * has a twin — Atlas imported some on purpose — can still be saved.
 *
 * A `beforeValidate` hook rather than a field `validate`, so it runs for a
 * draft save too: the bulk import creates drafts, and a repeat has to be
 * refused there rather than at the publish. Drafts count as well — importing
 * one file twice makes one set of drafts, not two.
 *
 * Thrown as an `APIError` with its own sentence, which the admin form shows as
 * a toast and the import records as the row's reason.
 */

import type { CollectionBeforeValidateHook, PayloadRequest } from 'payload'

import { APIError } from 'payload'

import { DEFAULT_LOCALE, type LocalizedText } from '@/lib/locales'
import { getLocalDateISO, getLocalTimeHHMM } from '@/lib/schedule/scheduleHooks'
import { relationId } from '@/lib/utilities/relationId'
import type { Event } from '@/payload-types'

type Candidate = Pick<
  Event,
  'id' | 'label' | 'eventType' | 'schedule' | 'address' | 'onlineUrl' | 'inactive'
>

export const refuseDuplicateClass: CollectionBeforeValidateHook = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  if (operation !== 'create' && operation !== 'update') return data
  const merged = { ...(originalDoc ?? {}), ...(data ?? {}) } as Partial<Event>
  // An update that leaves the class's identity alone cannot make it a repeat.
  // Checking anyway refused every save of a class that already had a twin —
  // a manager's edit, and the bookkeeping write a registration triggers, which
  // took the registration down with it.
  if (
    operation === 'update' &&
    originalDoc &&
    sameIdentity(originalDoc as Partial<Event>, merged)
  ) {
    return data
  }
  const twin = await findDuplicateClass(req, merged, originalDoc?.id as number | undefined)
  if (twin) {
    throw new APIError(
      `This class repeats #${twin.id} "${twin.label ?? ''}": same type, region, place, start time and schedule.`,
      400,
      { code: 'duplicate_class', eventId: twin.id },
      true,
    )
  }
  return data
}

/**
 * The class already listed that `event` would repeat, or null. Shared with the
 * bulk import, which checks each row before handing it to be created.
 */
export async function findDuplicateClass(
  req: PayloadRequest,
  event: Partial<Event>,
  exceptId?: number,
): Promise<null | { id: number; label: string }> {
  const key = classKey(event)
  const regionId = relationId(event.region)
  if (!key || regionId === null) return null

  const { docs } = await req.payload.find({
    collection: 'events',
    where: {
      and: [
        { region: { equals: regionId } },
        { eventType: { equals: event.eventType } },
        ...(exceptId === undefined ? [] : [{ id: { not_equals: exceptId } }]),
      ],
    },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    // ⚠ The stored columns `classKey` reads and nothing else. Selecting the
    // whole schedule group runs its virtual `icalRule` and `upcomingDates` for
    // every class in the region, on every save — which made a 500-row import
    // quadratic in its own drafts.
    select: {
      // `label`, never the computed `title`, whose auto-title reads the
      // schedule group this select keeps out.
      label: true,
      eventType: true,
      inactive: true,
      onlineUrl: true,
      address: { street: true },
      schedule: {
        firstDate: true,
        firstDate_tz: true,
        recurrenceType: true,
        weekdays: true,
        interval: true,
        monthlyMode: true,
        monthDay: true,
        weekNumber: true,
        weekdayOfMonth: true,
      },
    },
    req,
  })
  const twin = (docs as Candidate[]).find((candidate) => classKey(candidate) === key)
  return twin ? { id: twin.id, label: twin.label ?? '' } : null
}

/** Whether two states of a class share the identity `findDuplicateClass` compares. */
function sameIdentity(before: Partial<Event>, after: Partial<Event>): boolean {
  return (
    relationId(before.region) === relationId(after.region) &&
    classKey(before as Partial<Candidate>) === classKey(after as Partial<Candidate>)
  )
}

/** The identity of a class with a time, or null for one without. */
export function classKey(event: Partial<Candidate>): string | null {
  const schedule = event.schedule
  if (event.inactive || !schedule?.firstDate || !schedule.firstDate_tz) return null
  const start = getLocalTimeHHMM(schedule.firstDate, schedule.firstDate_tz)
  const date = getLocalDateISO(schedule.firstDate, schedule.firstDate_tz)
  if (!start || !date) return null
  const weekdays = [...(schedule.weekdays ?? [])].sort().join(',')
  const place =
    event.eventType === 'offline' ? streetKey(event.address?.street) : urlKey(event.onlineUrl)
  return [
    event.eventType,
    schedule.recurrenceType ?? 'once',
    weekdays,
    start,
    place,
    cadenceKey(schedule, date),
  ].join('|')
}

/**
 * What still tells two schedules apart once type, weekdays and start time
 * match. A one-off is its date — two single classes at one address on
 * different days are two classes. A repeat is its cadence, which the first
 * date does not stand in for: the same weekly slot started in March and in
 * June is one class listed twice.
 */
function cadenceKey(schedule: NonNullable<Candidate['schedule']>, localDate: string): string {
  const every = schedule.interval ?? 1
  switch (schedule.recurrenceType) {
    case 'DAILY':
    case 'WEEKLY':
      return String(every)
    case 'MONTHLY':
      return schedule.monthlyMode === 'weekday'
        ? [every, schedule.weekNumber, schedule.weekdayOfMonth].join(',')
        : [every, schedule.monthDay].join(',')
    default:
      return localDate
  }
}

/**
 * ⚠ `street` is localized, so a `locale: 'all'` write — `localizeEventAddress`'s
 * — hands this hook, and the twin query on its request, a locale-keyed object.
 * The default locale stands for the whole map, as it does for every locale
 * Payload falls back from.
 */
function streetKey(street: LocalizedText | string | null | undefined): string {
  const text = typeof street === 'object' && street !== null ? street[DEFAULT_LOCALE] : street
  return (text ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

function urlKey(url: string | null | undefined): string {
  return (url ?? '').trim().toLowerCase()
}
