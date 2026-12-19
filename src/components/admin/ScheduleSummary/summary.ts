import type { FormState } from 'payload'

import { describeSchedule } from '@/lib/schedule/summary'
import type { EventSchedule, ExclusionRange } from '@/types/schedule'

/** What the banner says. */
interface Summary {
  title: string
  detail: string
}

const EMPTY: Summary = {
  title: 'No schedule yet',
  detail:
    'Set the first date and time below, and how often it repeats. A summary appears here as you fill them in.',
}

/**
 * The group's sub-fields sit at flat paths — `{groupPath}.{subField}`, a break's
 * at `{groupPath}.exclusions.{row}.{subField}`. Read as whatever sits at the
 * group's own level, so a field added to `Events.ts` reaches the banner with no
 * edit here.
 */
function extractScheduleValues(formState: FormState, groupPath: string): Partial<EventSchedule> {
  const prefix = `${groupPath}.`
  const get = (subField: string) => formState[`${prefix}${subField}`]?.value
  // `exclusions` holds its rows, never a value: form state carries the array
  // itself as a row count.
  const level = Object.keys(formState).flatMap((path): [string, unknown][] => {
    const name = path.startsWith(prefix) ? path.slice(prefix.length) : ''
    if (name === '' || name === 'exclusions' || name.includes('.')) return []
    return [[name, get(name)]]
  })
  const rows = formState[`${prefix}exclusions`]?.rows ?? []
  return {
    ...(Object.fromEntries(level) as Partial<EventSchedule>),
    exclusions: rows.map((_, row) => ({
      startDate: get(`exclusions.${row}.startDate`) as ExclusionRange['startDate'],
      endDate: get(`exclusions.${row}.endDate`) as ExclusionRange['endDate'],
      reason: get(`exclusions.${row}.reason`) as ExclusionRange['reason'],
    })),
  }
}

/**
 * The schedule as the banner states it (`describeSchedule`): the sentence as
 * its title, the zone, a future start and the breaks below it. Until a first
 * date is set, what to fill in.
 */
export function summarizeSchedule(formState: FormState, groupPath: string): Summary | null {
  const values = extractScheduleValues(formState, groupPath)
  if (!values.firstDate) return EMPTY

  const description = describeSchedule(values)
  if (!description) return null
  return {
    title: description.sentence,
    detail: [description.zone, ...description.notes].join(' · '),
  }
}
