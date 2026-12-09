/**
 * The two ends of the translation-key protocol in this repo: the key a row names, and the marks
 * the email preview renders with. The shared module's own behaviour is in
 * `translation-preview.spec.ts`.
 */
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'

import { previewOrigin } from '@/components/admin/TranslationsRow/focusTarget'
import { RegistrationConfirmationEmail } from '@/emails/RegistrationConfirmationEmail'
import { isAdminPreviewPage } from '@/lib/livePreview/adminPages'
import { readMarks } from '@/lib/livePreview/translationPreview'
import { leafPath } from '@/lib/translations/catalog'
import {
  emailStringSchemaKey,
  markEmailStrings,
  mergeEmailStrings,
} from '@/lib/translations/emailStrings'
import { getEmailBrand, renderEmail } from '@/plugins/email'

import { ENGLISH_EMAIL_STRINGS } from '../utils/emailStrings'

describe('the key a translations row names', () => {
  it('is the dotted path the site reads the string at', () => {
    expect(leafPath(null, 'emails', 'when_label')).toBe('emails.when_label')
    expect(leafPath('event', 'display', 'register_now')).toBe('event.display.register_now')
  })

  it('is posted only to a preview frame the panel has a URL for', () => {
    expect(previewOrigin('https://atlas.example/?locale=fr', 'https://cms.example')).toBe(
      'https://atlas.example',
    )
    expect(previewOrigin('/live-preview/emails', 'https://cms.example')).toBe('https://cms.example')
    expect(previewOrigin('', 'https://cms.example')).toBeNull()
    expect(previewOrigin(undefined, 'https://cms.example')).toBeNull()
  })
})

describe('the email strings a preview marks', () => {
  it('name the group a translator edits each one in', () => {
    expect(emailStringSchemaKey('when_label')).toBe('emails.when_label')
    expect(emailStringSchemaKey('sessions_count_few')).toBe('emails.sessions_count')
    expect(emailStringSchemaKey('recurrence_weekly_1')).toBe('event.recurrence.weekly_1')
  })

  it('take the form’s words over the base, and the base where a field is blank', () => {
    const merged = mergeEmailStrings(ENGLISH_EMAIL_STRINGS, {
      emails: { when_label: 'Quand', where_label: ' ' },
      event: { recurrence: { weekly_1: 'Chaque %{weekday}' } },
    })

    expect(merged.when_label).toBe('Quand')
    expect(merged.where_label).toBe(ENGLISH_EMAIL_STRINGS.where_label)
    expect(merged.recurrence_weekly_1).toBe('Chaque %{weekday}')
  })

  it('keep their keys through a real template render', async () => {
    const strings = markEmailStrings(ENGLISH_EMAIL_STRINGS, {})

    const { html } = await renderEmail(
      createElement(RegistrationConfirmationEmail, {
        brand: getEmailBrand('sahaj-atlas'),
        details: {
          contact: null,
          description: null,
          eventTitle: 'Sample',
          location: { address: '1 Example Street', mapsUrl: null, type: 'offline' },
          scheduleLine: 'Every Thursday',
          sessions: 3,
        },
        name: 'Maria',
        strings,
      }),
    )
    const keys = readMarks(html)

    expect(keys).toContain('emails.confirmation_heading')
    expect(keys).toContain('emails.when_label')
    expect(keys).toContain('emails.sessions_count')
  })
})

describe('an admin-hosted preview page', () => {
  it('is named by a key the admin has, never an inherited name', () => {
    expect(isAdminPreviewPage('emails')).toBe(true)
    expect(isAdminPreviewPage('toString')).toBe(false)
    expect(isAdminPreviewPage(undefined)).toBe(false)
  })
})
