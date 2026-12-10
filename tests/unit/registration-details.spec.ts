/**
 * Unit tests for the registrant confirmation email's content shaping.
 *
 * These are the *facts* the email states (schedule in words, where, host), read
 * in the registrant's locale. Chrome is covered by `email-strings.spec.ts`.
 */
import { describe, expect, it } from 'vitest'

import {
  buildRegistrationEmailDetails,
  mapsUrl,
  registrationScheduleLine,
  type ScheduleText,
  sessionCount,
} from '@/lib/notifications/registrationDetails'
import type { Event } from '@/payload-types'

import { ENGLISH_EMAIL_STRINGS } from '../utils/emailStrings'

// 19:00 in Europe/London on Tue 21 Jul 2026 (BST) == 18:00 UTC.
const FIRST_DATE = '2026-07-21T18:00:00.000Z'

type Schedule = NonNullable<Event['schedule']>

const english: ScheduleText = { strings: ENGLISH_EMAIL_STRINGS }

/** The two subjects, read in English unless a case names its own text. */
const scheduleLine = (schedule: Schedule | null, text: ScheduleText = english) =>
  registrationScheduleLine(schedule, text)
const emailDetails = (
  ...[event, text = english]: [Parameters<typeof buildRegistrationEmailDetails>[0], ScheduleText?]
) => buildRegistrationEmailDetails(event, text)

function schedule(overrides: Partial<Schedule> = {}): Schedule {
  return {
    firstDate: FIRST_DATE,
    firstDate_tz: 'Europe/London',
    ...overrides,
  } as Schedule
}

// `title` is widened to allow `null`: the collection requires it, so that state
// is unreachable in practice, but the shaper defends against it with an
// id-based fallback and the case below asserts that defence.
function event(overrides: Partial<Omit<Event, 'title'>> & { title?: string | null } = {}): Event {
  return {
    id: 1,
    title: 'Meditation Class',
    eventType: 'offline',
    schedule: schedule({ recurrenceType: 'WEEKLY', weekdays: ['TU'] }),
    ...overrides,
  } as Event
}

describe('registrationScheduleLine', () => {
  it('renders recurrence plus a time span in the event timezone', () => {
    const line = scheduleLine(
      schedule({ recurrenceType: 'WEEKLY', weekdays: ['TU'], endTime: '20:30' }),
    )

    // 19:00 local, not the 18:00 UTC the column stores.
    expect(line).toContain('Tuesday')
    expect(line).toContain('7:00')
    expect(line).toContain('8:30 PM')
    expect(line).toContain('GMT+1')
  })

  /** ⚠ The registrant's locale, and the widget's own recurrence keys. */
  it('reads in the registrant’s locale: weekday, clock and sentence', () => {
    const line = scheduleLine(
      schedule({ recurrenceType: 'WEEKLY', weekdays: ['TU', 'TH'], endTime: '20:30' }),
      {
        locale: 'de',
        strings: { ...ENGLISH_EMAIL_STRINGS, recurrence_weekly_multi: 'Jeden %{weekdays}' },
      },
    )
    expect(line).toContain('Jeden Dienstag und Donnerstag')
    expect(line).toContain('19:00 – 20:30')
  })

  it('renders only the start time when no endTime is set', () => {
    const line = scheduleLine(schedule({ recurrenceType: 'WEEKLY', weekdays: ['TU'] }))

    expect(line).toContain('7:00 PM')
    expect(line).not.toContain('–')
  })

  it('renders a one-off as a full date rather than a recurrence phrase', () => {
    const line = scheduleLine(schedule())

    expect(line).toContain('21 July 2026')
    // The recurrence template's lead word, read from the defaults.
    expect(line).not.toContain(ENGLISH_EMAIL_STRINGS.recurrence_weekly_1.split(' ')[0])
  })

  it('uses the event timezone, not the machine timezone (IST case)', () => {
    const line = scheduleLine(
      schedule({
        firstDate: '2026-07-21T13:30:00.000Z', // 19:00 IST
        firstDate_tz: 'Asia/Kolkata',
        recurrenceType: 'WEEKLY',
        weekdays: ['TU'],
      }),
    )

    expect(line).toContain('7:00 PM')
    expect(line).toContain('GMT+5:30')
  })

  it('ignores an endTime at or before the start rather than emitting a reversed span', () => {
    const line = scheduleLine(
      schedule({ recurrenceType: 'WEEKLY', weekdays: ['TU'], endTime: '18:00' }),
    )

    expect(line).not.toContain('–')
    expect(line).toContain('7:00 PM')
  })

  it('returns an empty string when there is no firstDate', () => {
    expect(scheduleLine(null)).toBe('')
    expect(scheduleLine({} as Schedule)).toBe('')
  })

  it('renders endTime as written across a DST transition', () => {
    // London leaves BST at 02:00 on 2026-10-25, so a 01:00–03:00 event that day
    // spans two wall-clock hours but three real ones. Deriving the end from a
    // real-time offset off the start renders it as 2:00 AM — endTime is a
    // wall-clock string and must be formatted as written.
    const line = scheduleLine(
      schedule({
        firstDate: '2026-10-25T00:00:00.000Z', // 01:00 BST
        firstDate_tz: 'Europe/London',
        endTime: '03:00',
      }),
    )

    expect(line).toContain('1:00 AM')
    expect(line).toContain('3:00 AM')
    expect(line).not.toContain('2:00 AM')
  })

  it('ignores a malformed endTime', () => {
    const line = scheduleLine(
      schedule({ recurrenceType: 'WEEKLY', weekdays: ['TU'], endTime: '99:99' }),
    )
    expect(line).not.toContain('–')
    expect(line).toContain('7:00 PM')
  })

  it('uses no narrow no-break space (renders as a stray glyph in some clients)', () => {
    const line = scheduleLine(schedule({ recurrenceType: 'DAILY', endTime: '20:30' }))
    expect(line).not.toMatch(/ /)
  })
})

describe('sessionCount', () => {
  it('returns the count for a bounded course', () => {
    expect(
      sessionCount(schedule({ recurrenceType: 'WEEKLY', endingType: 'count', count: 8 })),
    ).toBe(8)
  })

  it('returns null for an open-ended class', () => {
    expect(sessionCount(schedule({ recurrenceType: 'WEEKLY' }))).toBeNull()
  })

  it('returns null for an until-bounded run (total needs the recurrence expanded)', () => {
    expect(
      sessionCount(
        schedule({ recurrenceType: 'WEEKLY', endingType: 'until', untilDate: '2026-09-30' }),
      ),
    ).toBeNull()
  })

  it('returns null for a one-off', () => {
    expect(sessionCount(schedule())).toBeNull()
  })
})

describe('mapsUrl', () => {
  it('prefers geocoded coordinates', () => {
    const url = mapsUrl({ address: { latitude: 51.5074, longitude: -0.1278 } } as Event)
    expect(url).toBe('https://www.google.com/maps/search/?api=1&query=51.5074,-0.1278')
  })

  it('falls back to an encoded address query when not geocoded', () => {
    const url = mapsUrl({ address: { street: '12 Example St', city: 'London' } } as Event)
    expect(url).toContain('12%20Example%20St')
    expect(url).toContain('London')
  })

  it('returns null with neither coordinates nor address', () => {
    expect(mapsUrl({ address: {} } as Event)).toBeNull()
  })
})

describe('buildRegistrationEmailDetails', () => {
  it('shapes an online event with the join URL', () => {
    const details = emailDetails(
      event({ eventType: 'online', onlineUrl: 'https://meet.example/abc' }),
    )

    expect(details.location).toEqual({ type: 'online', joinUrl: 'https://meet.example/abc' })
  })

  it('shapes an offline event with address and maps link', () => {
    const details = emailDetails(
      event({
        eventType: 'offline',
        address: { street: '12 Example St', city: 'London', latitude: 51.5, longitude: -0.12 },
      }),
    )

    expect(details.location.type).toBe('offline')
    if (details.location.type !== 'offline') throw new Error('expected offline')
    expect(details.location.address).toContain('12 Example St')
    expect(details.location.mapsUrl).toContain('51.5,-0.12')
  })

  it('marks an online event with no URL as unspecified rather than rendering an empty button', () => {
    const details = emailDetails(event({ eventType: 'online', onlineUrl: null }))
    expect(details.location).toEqual({ type: 'unspecified' })
  })

  it('marks an offline event with no address as unspecified', () => {
    const details = emailDetails(event({ eventType: 'offline', address: {} }))
    expect(details.location).toEqual({ type: 'unspecified' })
  })

  it('joins host name and phone, and falls back to null when absent', () => {
    expect(emailDetails(event({ contactName: 'Ana', contactPhone: '+44 123' })).contact).toBe(
      'Ana · +44 123',
    )
    expect(emailDetails(event()).contact).toBeNull()
  })

  it('flattens the description, and falls back to null when the field is empty', () => {
    const description = {
      root: {
        type: 'root',
        children: [{ type: 'paragraph', children: [{ type: 'text', text: 'Bring a cushion.' }] }],
      },
    }

    expect(emailDetails(event({ description } as never)).description).toBe('Bring a cushion.')
    // The template renders a `null` description as nothing, so the empty string
    // Lexical flattening gives must not reach it.
    expect(emailDetails(event({ description: null })).description).toBeNull()
  })

  it('falls back to an id-based title when the event has none', () => {
    expect(emailDetails(event({ id: 42, title: null })).eventTitle).toBe('Event #42')
  })
})
