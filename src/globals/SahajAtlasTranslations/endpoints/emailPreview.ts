import type { Endpoint } from 'payload'

import { createElement, type ReactElement } from 'react'
import { z } from 'zod'

import { PostEventFollowUpEmail } from '@/emails/PostEventFollowUpEmail'
import { RegistrationConfirmationEmail } from '@/emails/RegistrationConfirmationEmail'
import { SessionReminderEmail } from '@/emails/SessionReminderEmail'
import { parseBody, requireActiveManager } from '@/lib/endpoints'
import { markText } from '@/lib/livePreview/translationMarks'
import { isValidLocale, type LocaleCode } from '@/lib/locales'
import {
  buildRegistrationEmailDetails,
  buildReminderEmailDetails,
} from '@/lib/notifications/registrationDetails'
import {
  mergeEmailStrings,
  resolveEmailStrings,
  type EmailStringKey,
  type EmailStrings,
} from '@/lib/translations/emailStrings'
import { createTranslator } from '@/lib/translations/translator'
import type { Event } from '@/payload-types'
import { getEmailBrand, renderEmail } from '@/plugins/email'

const bodySchema = z.object({
  locale: z.string().refine(isValidLocale, 'Unknown locale.'),
  /** The edit form's values, as Payload posts them to the preview panel. */
  data: z.unknown(),
})

/** The sample emails, in the order a registrant receives them. */
export const PREVIEW_EMAILS = [
  'confirmation',
  'confirmation-online',
  'reminder',
  'followup',
] as const

export type PreviewEmailId = (typeof PREVIEW_EMAILS)[number]

export interface EmailPreviewResponse {
  emails: Record<PreviewEmailId, { html: string; subject: string }>
  /** The unsubscribe page's copy, interpolated, in each of its three states. */
  unsubscribe: {
    confirm: string
    doneMessage: string
    doneTitle: string
    errorMessage: string
    errorTitle: string
    heading: string
    intro: string
    working: string
  }
}

const RECURRENCE_PREFIX = 'recurrence_'
const PLURAL_FORM = /_(zero|one|two|few|many|other)$/

/**
 * The key a translator sees for one email string: `recurrence_*` lives in the
 * `event.recurrence` group, and a plural form belongs to its base key.
 */
export function emailStringSchemaKey(key: EmailStringKey): string {
  if (key.startsWith(RECURRENCE_PREFIX))
    return `event.recurrence.${key.slice(RECURRENCE_PREFIX.length)}`

  return `emails.${key.replace(PLURAL_FORM, '')}`
}

const marked = (strings: EmailStrings): EmailStrings =>
  Object.fromEntries(
    Object.entries(strings).map(([key, value]) => [
      key,
      markText(value, emailStringSchemaKey(key as EmailStringKey)),
    ]),
  ) as EmailStrings

const SAMPLE_TITLE = 'Thursday Evening Meditation'
const SAMPLE_NAME = 'Maria'
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const

/**
 * A weekly eight-session course, a week from now at 7 pm London time, so every
 * line a real class fills — schedule, session count, venue, host — is drawn.
 * Nothing here is read from the database.
 */
function sampleEvent(eventType: 'offline' | 'online'): { event: Event; firstDate: string } {
  const first = new Date()
  first.setUTCDate(first.getUTCDate() + 7)
  first.setUTCHours(18, 0, 0, 0)
  const firstDate = first.toISOString()

  const event = {
    id: 0,
    title: SAMPLE_TITLE,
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
  } as unknown as Event

  return { event, firstDate }
}

/**
 * `POST /api/globals/sy-atlas-translations/email-preview`
 *
 * Every registrant email, rendered through the real templates from the words a
 * translator has typed but not saved, each string carrying its key's invisible
 * mark (`@/lib/livePreview/translationMarks`) so the emails tab's preview can
 * outline the one being edited. A key left empty shows its English, as the
 * widget's own preview does.
 *
 * Admin-panel only, so it skips the API-client guard: {@link requireActiveManager}
 * admits `managers` callers alone, and the answer holds nothing but the posted
 * strings, the published English and a fixed sample class.
 */
export const atlasEmailPreview: Endpoint = {
  handler: async (req) => {
    const denied = requireActiveManager(req)
    if (denied) return denied

    const parsed = await parseBody(req, bodySchema)
    if (!parsed.ok) return parsed.response

    const locale = parsed.data.locale as LocaleCode
    const english = await resolveEmailStrings({ locale: 'en', payload: req.payload, req })
    const strings = marked(mergeEmailStrings(english, parsed.data.data))
    const t = createTranslator(strings, locale)
    const brand = getEmailBrand('sahaj-atlas')

    const render = async (subject: string, element: ReactElement) => ({
      html: (await renderEmail(element)).html,
      subject,
    })

    const inPerson = sampleEvent('offline')
    const online = sampleEvent('online')
    const confirmation = (sample: typeof inPerson) =>
      createElement(RegistrationConfirmationEmail, {
        brand,
        details: buildRegistrationEmailDetails(sample.event, { locale, strings }),
        locale,
        name: SAMPLE_NAME,
        strings,
        websiteUrl: 'https://example.org',
      })

    const subject = t('confirmation_subject', { event: SAMPLE_TITLE })
    const [first, second, reminder, followup] = await Promise.all([
      render(subject, confirmation(inPerson)),
      render(subject, confirmation(online)),
      render(
        t('reminder_subject', { event: SAMPLE_TITLE }),
        createElement(SessionReminderEmail, {
          brand,
          details: buildReminderEmailDetails(inPerson.event, inPerson.firstDate, {
            locale,
            strings,
          }),
          name: SAMPLE_NAME,
          strings,
          unsubscribeUrl: '#',
        }),
      ),
      render(
        t('followup_subject', { event: SAMPLE_TITLE }),
        createElement(PostEventFollowUpEmail, {
          brand,
          eventTitle: SAMPLE_TITLE,
          registrantName: SAMPLE_NAME,
          sections: [{ confirmUrl: '#', denyUrl: '#', type: 'feedback-ask' }],
          strings,
        }),
      ),
    ])

    const body: EmailPreviewResponse = {
      emails: {
        confirmation: first,
        'confirmation-online': second,
        followup,
        reminder,
      },
      unsubscribe: {
        confirm: strings.unsubscribe_confirm_cta,
        doneMessage: strings.unsubscribe_done_message,
        doneTitle: strings.unsubscribe_done_title,
        errorMessage: strings.unsubscribe_error_message,
        errorTitle: strings.unsubscribe_error_title,
        heading: strings.unsubscribe_heading,
        intro: t('unsubscribe_intro', { event: SAMPLE_TITLE }),
        working: strings.unsubscribe_working,
      },
    }

    return Response.json(body, { headers: { 'Cache-Control': 'no-store' } })
  },
  method: 'post',
  path: '/email-preview',
}
