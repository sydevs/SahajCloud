/**
 * The one fixed class every registrant-email preview renders from — the
 * translations tab's Emails page and a service's branding sample.
 *
 * A weekly eight-session course, a week from now at 7 pm London time, so every
 * line a real class fills — schedule, session count, venue, host — is drawn.
 * Nothing here is read from the database, and no row is touched: a preview
 * shows the words and the branding, never the data.
 */

import type { RegistrationEmailEvent } from '@/lib/notifications/registrationDetails'

export const SAMPLE_EVENT_TITLE = 'Thursday Evening Meditation'
export const SAMPLE_REGISTRANT_NAME = 'Maria'

const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const

export function sampleEvent(eventType: 'offline' | 'online'): {
  event: RegistrationEmailEvent
  firstDate: string
} {
  const first = new Date()
  first.setUTCDate(first.getUTCDate() + 7)
  first.setUTCHours(18, 0, 0, 0)
  const firstDate = first.toISOString()

  const event: RegistrationEmailEvent = {
    id: 0,
    description: null,
    title: SAMPLE_EVENT_TITLE,
    eventType,
    onlineUrl: 'https://example.org/join',
    address: {
      street: '12 Example Street',
      city: 'London',
      postCode: 'SW1A 1AA',
      country: 'GB',
      latitude: 51.5074,
      longitude: -0.1278,
    },
    contactName: 'Priya Deshmukh',
    contactPhone: '+44 20 7946 0000',
    schedule: {
      firstDate,
      firstDate_tz: 'Europe/London',
      recurrenceType: 'WEEKLY',
      interval: 1,
      weekdays: [WEEKDAYS[first.getUTCDay()]],
      endTime: '20:30',
      endingType: 'count',
      count: 8,
    },
  }

  return { event, firstDate }
}
