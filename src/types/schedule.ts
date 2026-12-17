import type { Event } from '@/payload-types'

/**
 * The stored `event.schedule` group, with the field's own `undefined` stripped.
 *
 * Values use RFC 5545 conventions: uppercase frequencies, two-letter day codes.
 * `lastDate`, `icalRule` and `upcomingDates` are derived columns recomputed on
 * write or read — part of the shape so a hook merging a previous schedule doc
 * over an incoming patch stays type-honest.
 *
 * Everything below derives from this rather than restating it: the hand-written
 * copies these replace were **wider than the CMS**, so `weekdays: ['Monday']`
 * type-checked and was then rejected at write (#671).
 */
export type EventSchedule = NonNullable<Event['schedule']>

/**
 * A single exclusion date range within the exclusions array.
 * When endDate is omitted, only startDate is excluded (single-date exclusion).
 *
 * Optional fields are `| null` because that is how Payload stores them, so a
 * schedule read off a document assigns without a cast.
 */
export type ExclusionRange = NonNullable<EventSchedule['exclusions']>[number]

/**
 * ⚠ **A schedule the caller only partly holds is `Partial<EventSchedule>`, spelled
 * out at the call site** — it had a name here and needs none. It is genuinely not
 * `Event['schedule']`, which keeps `firstDate` and `firstDate_tz` required, where a
 * field hook's `siblingData` or a merge over an incoming patch has neither.
 */
