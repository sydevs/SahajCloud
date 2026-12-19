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
 * Read the schedule group's values from form state, where its sub-fields sit
 * as flat paths: `{groupPath}.{subField}`, and each break's at
 * `{groupPath}.exclusions.{row}.{subField}`.
 */
function extractScheduleValues(formState: FormState, groupPath: string): Partial<EventSchedule> {
  const get = (subField: string) => formState[`${groupPath}.${subField}`]?.value
  const rows = formState[`${groupPath}.exclusions`]?.rows ?? []
  return {
    firstDate: get('firstDate') as EventSchedule['firstDate'],
    firstDate_tz: get('firstDate_tz') as EventSchedule['firstDate_tz'],
    endTime: get('endTime') as EventSchedule['endTime'],
    recurrenceType: get('recurrenceType') as EventSchedule['recurrenceType'],
    interval: get('interval') as EventSchedule['interval'],
    weekdays: get('weekdays') as EventSchedule['weekdays'],
    monthlyMode: get('monthlyMode') as EventSchedule['monthlyMode'],
    monthDay: get('monthDay') as EventSchedule['monthDay'],
    weekNumber: get('weekNumber') as EventSchedule['weekNumber'],
    weekdayOfMonth: get('weekdayOfMonth') as EventSchedule['weekdayOfMonth'],
    endingType: get('endingType') as EventSchedule['endingType'],
    count: get('count') as EventSchedule['count'],
    untilDate: get('untilDate') as EventSchedule['untilDate'],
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
  return { title: description.sentence, detail: [description.zone, ...description.notes].join(' · ') }
}
