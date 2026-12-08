import type { Endpoint } from 'payload'

import { createElement, type ReactElement } from 'react'
import { z } from 'zod'

import { PostEventFollowUpEmail } from '@/emails/PostEventFollowUpEmail'
import { RegistrationConfirmationEmail } from '@/emails/RegistrationConfirmationEmail'
import { SessionReminderEmail } from '@/emails/SessionReminderEmail'
import { parseBody, requireActiveManager } from '@/lib/endpoints'
import {
  sampleEvent,
  SAMPLE_EVENT_TITLE,
  SAMPLE_REGISTRANT_NAME,
} from '@/lib/livePreview/sampleEvent'
import { isValidLocale, type LocaleCode } from '@/lib/locales'
import {
  buildRegistrationEmailDetails,
  buildReminderEmailDetails,
} from '@/lib/notifications/registrationDetails'
import { emailStringsBeneath, markEmailStrings } from '@/lib/translations/emailStrings'
import { createTranslator } from '@/lib/translations/translator'
import { getEmailBrand, renderEmail } from '@/plugins/email'

const bodySchema = z.object({
  locale: z.string().refine(isValidLocale, 'Unknown locale.'),
  /** The edit form's values, as Payload posts them to the preview panel. */
  data: z.unknown(),
})

/** The sample emails a translator is shown. The panel owns their order. */
export type PreviewEmailId = 'confirmation' | 'confirmation-online' | 'followup' | 'reminder'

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

/**
 * `POST /api/globals/sy-atlas-translations/email-preview`
 *
 * Every registrant email, rendered through the real templates from the words a
 * translator has typed but not saved. Each string carries its key's invisible mark
 * (`@/lib/livePreview/translationPreview`) so the preview can outline the one being
 * edited. An empty key shows what a reader of the locale would get without it —
 * its machine translation, then English — as the widget's own preview does.
 *
 * Admin-panel only, so it skips the API-client guard: {@link requireActiveManager}
 * admits `managers` alone, and the answer holds only the posted strings, the
 * copy beneath them and a fixed sample class.
 */
export const atlasEmailPreview: Endpoint = {
  handler: async (req) => {
    const denied = requireActiveManager(req)
    if (denied) return denied

    const parsed = await parseBody(req, bodySchema)
    if (!parsed.ok) return parsed.response

    const locale = parsed.data.locale as LocaleCode
    // The form carries the locale's own overrides; beneath them, what a reader
    // of the locale would otherwise get.
    const beneath = await emailStringsBeneath({ payload: req.payload, req }, locale)
    const strings = markEmailStrings(beneath, parsed.data.data)
    const t = createTranslator(strings, locale)
    const brand = getEmailBrand('sahaj-atlas')

    const render = async (subject: string, element: ReactElement) => ({
      html: (await renderEmail(element)).html,
      subject,
    })

    const inPerson = sampleEvent('offline')
    const online = sampleEvent('online')
    const confirmationEmail = (sample: typeof inPerson) =>
      createElement(RegistrationConfirmationEmail, {
        brand,
        details: buildRegistrationEmailDetails(sample.event, { locale, strings }),
        locale,
        name: SAMPLE_REGISTRANT_NAME,
        strings,
        websiteUrl: 'https://example.org',
      })

    const subject = t('confirmation_subject', { event: SAMPLE_EVENT_TITLE })
    const [confirmation, confirmationOnline, reminder, followup] = await Promise.all([
      render(subject, confirmationEmail(inPerson)),
      render(subject, confirmationEmail(online)),
      render(
        t('reminder_subject', { event: SAMPLE_EVENT_TITLE }),
        createElement(SessionReminderEmail, {
          brand,
          details: buildReminderEmailDetails(inPerson.event, inPerson.firstDate, {
            locale,
            strings,
          }),
          name: SAMPLE_REGISTRANT_NAME,
          strings,
          unsubscribeUrl: '#',
        }),
      ),
      render(
        t('followup_subject', { event: SAMPLE_EVENT_TITLE }),
        createElement(PostEventFollowUpEmail, {
          brand,
          eventTitle: SAMPLE_EVENT_TITLE,
          registrantName: SAMPLE_REGISTRANT_NAME,
          sections: [{ confirmUrl: '#', denyUrl: '#', type: 'feedback-ask' }],
          strings,
        }),
      ),
    ])

    const body: EmailPreviewResponse = {
      emails: {
        confirmation,
        'confirmation-online': confirmationOnline,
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
        intro: t('unsubscribe_intro', { event: SAMPLE_EVENT_TITLE }),
        working: strings.unsubscribe_working,
      },
    }

    return Response.json(body, { headers: { 'Cache-Control': 'no-store' } })
  },
  method: 'post',
  path: '/email-preview',
}
