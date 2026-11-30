/**
 * Render tests for the registrant confirmation email.
 *
 * Follows `email-templates.spec.ts`: pure render contract, no Payload
 * bootstrap, no DB. Covers the AC's matrix — online + offline, two locales,
 * and a branded vs fallback client — plus the generated plain-text part.
 */
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'

import { RegistrationConfirmationEmail } from '@/emails/RegistrationConfirmationEmail'
import type { RegistrationEmailDetails } from '@/lib/notifications/registrationDetails'
import type { EmailStrings } from '@/lib/translations/emailStrings'
import { EMAIL_STRING_DEFAULTS } from '@/lib/translations/emailStrings'
import { createTranslator } from '@/lib/translations/translator'
import { getClientEmailBrand, getEmailBrand, renderEmail } from '@/plugins/email'

const ONLINE_URL = 'https://meet.example/abc-def'
const englishT = createTranslator(EMAIL_STRING_DEFAULTS)

const baseDetails: RegistrationEmailDetails = {
  eventTitle: 'Tuesday Evening Meditation',
  scheduleLine: 'Tuesdays, 7:00 – 8:30 PM GMT+1',
  sessions: 8,
  location: { type: 'online', joinUrl: ONLINE_URL },
  description: 'Bring a cushion and an open mind.',
  contact: 'Ana · +44 20 7946 0000',
}

const offlineDetails: RegistrationEmailDetails = {
  ...baseDetails,
  location: {
    type: 'offline',
    address: '12 Example Street, London, United Kingdom SW1A 1AA',
    mapsUrl: 'https://www.google.com/maps/search/?api=1&query=51.5,-0.12',
  },
}

/** A German locale's strings, as the resolver would return them. */
const germanStrings: EmailStrings = {
  ...EMAIL_STRING_DEFAULTS,
  confirmation_heading: 'Du bist angemeldet',
  confirmation_intro: 'Hallo %{name}, dein Platz ist bestätigt.',
  when_label: 'Wann',
  where_label: 'Wo',
  online_cta: 'Online teilnehmen',
}

/**
 * Decode the entities react-email emits, so assertions can use the source copy
 * verbatim. Without this, `You're` renders as `You&#x27;re` and a
 * `not.toContain("You're …")` assertion would pass for the wrong reason.
 */
function decodeEntities(html: string): string {
  return html
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

/** The rendered HTML alone, so a change to `renderEmail`'s return shape is a one-line fix. */
const renderHtml = async (element: Parameters<typeof renderEmail>[0]) =>
  (await renderEmail(element)).html

async function render(props: Partial<Parameters<typeof RegistrationConfirmationEmail>[0]> = {}) {
  const html = await renderHtml(
    createElement(RegistrationConfirmationEmail, {
      name: 'Jo',
      brand: getEmailBrand('sahaj-atlas'),
      strings: EMAIL_STRING_DEFAULTS,
      details: baseDetails,
      ...props,
    }),
  )
  return decodeEntities(html)
}

describe('RegistrationConfirmationEmail — online', () => {
  it('renders the join URL as a CTA *and* as selectable plain text', async () => {
    const html = await render()

    // Button-stripping clients are common, so the URL must survive twice.
    const occurrences = html.split(ONLINE_URL).length - 1
    expect(occurrences).toBeGreaterThanOrEqual(2)
    expect(html).toContain(EMAIL_STRING_DEFAULTS.online_cta)
    expect(html).toContain(EMAIL_STRING_DEFAULTS.online_link_hint)
  })

  it('renders the registrant name, event title, and schedule', async () => {
    const html = await render()

    expect(html).toContain('Jo')
    expect(html).toContain('Tuesday Evening Meditation')
    expect(html).toContain(baseDetails.scheduleLine)
    expect(html).toContain(englishT('sessions_count', { count: 8 }))
  })

  it('renders host contact and the description', async () => {
    const html = await render()

    expect(html).toContain('Ana')
    expect(html).toContain('Bring a cushion')
    expect(html).toContain(EMAIL_STRING_DEFAULTS.contact_label)
  })

  it('shows no address or directions button for an online event', async () => {
    const html = await render()

    expect(html).not.toContain('Example Street')
    expect(html).not.toContain(EMAIL_STRING_DEFAULTS.directions_cta)
  })
})

describe('RegistrationConfirmationEmail — offline', () => {
  it('renders the full address and a directions button', async () => {
    const html = await render({ details: offlineDetails })

    expect(html).toContain('12 Example Street')
    expect(html).toContain('SW1A 1AA')
    expect(html).toContain(EMAIL_STRING_DEFAULTS.directions_cta)
    expect(html).toContain('maps/search')
  })

  it('styles the directions button identically to the online CTA', async () => {
    const [offline, online] = await Promise.all([render({ details: offlineDetails }), render()])

    // Both are BrandButtons, so the brand gradient + padding must match. A
    // plain <a> (the old "View on map" link) carries neither.
    const buttonStyle = (html: string, label: string) =>
      html.slice(0, html.indexOf(label)).lastIndexOf('background-image:linear-gradient')

    expect(buttonStyle(offline, EMAIL_STRING_DEFAULTS.directions_cta)).toBeGreaterThan(-1)
    expect(buttonStyle(online, EMAIL_STRING_DEFAULTS.online_cta)).toBeGreaterThan(-1)
    expect(offline).toContain('padding:14px 30px')
    expect(online).toContain('padding:14px 30px')
  })

  it('renders no join-link section', async () => {
    const html = await render({ details: offlineDetails })

    expect(html).not.toContain(ONLINE_URL)
    expect(html).not.toContain(EMAIL_STRING_DEFAULTS.online_cta)
  })

  it('omits the directions button when the venue could not be located', async () => {
    const html = await render({
      details: {
        ...offlineDetails,
        location: { type: 'offline', address: 'Somewhere', mapsUrl: null },
      },
    })

    expect(html).toContain('Somewhere')
    expect(html).not.toContain(EMAIL_STRING_DEFAULTS.directions_cta)
  })
})

describe('RegistrationConfirmationEmail — localization', () => {
  it('renders the resolved strings for a second locale', async () => {
    const html = await render({ strings: germanStrings })

    expect(html).toContain('Du bist angemeldet')
    expect(html).toContain('Hallo Jo')
    expect(html).toContain('Wann')
    expect(html).toContain('Online teilnehmen')

    // Match element text, not the whole document: this fixture leaves
    // `confirmation_subject` untranslated on purpose (per-key fallback), so the
    // English subject legitimately still appears in <title> and the preview text.
    expect(html).toContain('>Du bist angemeldet<')
    expect(html).not.toContain(">You're registered<")
  })

  it('still renders English for keys the locale left untranslated', async () => {
    const html = await render({ strings: germanStrings })
    expect(html).toContain(EMAIL_STRING_DEFAULTS.contact_label)
  })

  it('selects the locale-correct plural form for the session count', async () => {
    // Russian needs one/few/many. With 5 sessions the correct form is `many`.
    // An unthreaded locale would fall back to English rules (giving `other`),
    // so this pins that the registrant `locale` actually reaches the plural selection.
    const ruStrings: EmailStrings = {
      ...EMAIL_STRING_DEFAULTS,
      sessions_count_one: '%{count} занятие',
      sessions_count_few: '%{count} занятия',
      sessions_count_many: '%{count} занятий',
      sessions_count_other: '%{count} занятия',
    }
    const html = await render({
      strings: ruStrings,
      details: { ...baseDetails, sessions: 5 },
      locale: 'ru',
    })

    expect(html).toContain('5 занятий') // ru 5 → many
    expect(html).not.toContain('5 занятия') // the `other` / English-fallback form
  })
})

describe('RegistrationConfirmationEmail — client branding', () => {
  it('uses the client service title and colour when configured', async () => {
    const brand = getClientEmailBrand({
      title: 'Sahaja Yoga London',
      site: { domain: 'sahajayogalondon.example' },
      color1: '#123456',
      color2: '#654321',
      logo: null,
    })

    const html = await render({ brand, websiteUrl: 'https://example.org' })

    expect(html).toContain('Sahaja Yoga London')
    expect(html).toContain('#123456')
    expect(html).toContain('https://example.org')
    expect(html).toContain(englishT('footer_website', { name: 'Sahaja Yoga London' }))
  })

  it('names a service with no title by its site domain', () => {
    const brand = getClientEmailBrand({
      title: '  ',
      site: { domain: 'sahajayogalondon.example' },
      color1: null,
      color2: null,
      logo: null,
    })

    expect(brand.productName).toBe('sahajayogalondon.example')
  })

  it('falls back to the Atlas project brand for an unconfigured client', async () => {
    const fallback = getEmailBrand('sahaj-atlas')
    const brand = getClientEmailBrand({
      title: null,
      site: null,
      color1: null,
      color2: null,
      logo: null,
    })

    expect(brand.productName).toBe(fallback.productName)
    expect(brand.colors.primary).toBe(fallback.colors.primary)
    // The logo is the one field that does not fall back to Sahaj Atlas: a service
    // with none is shown with the We Meditate icon, as the Install tab previews it.
    expect(brand.iconUrl).toBe(getEmailBrand('wemeditate-web').iconUrl)

    const html = await render({ brand })
    expect(html).toContain(fallback.productName)
  })

  it('omits the footer website link when the client has no website', async () => {
    const html = await render({ websiteUrl: null })
    expect(html).not.toContain(englishT('footer_website', { name: '' }))
  })
})

describe('RegistrationConfirmationEmail — event title', () => {
  it('renders the title inside the detail block, above the When row', async () => {
    const html = await render({ details: offlineDetails })

    // The detail block is the white card the rows live in.
    const cardAt = html.indexOf('background-color:#ffffff;border-radius:6px')
    // Search from the card onward: the title also appears in <title> and the
    // hidden preview text, both of which precede the body.
    const titleAt = html.indexOf(baseDetails.eventTitle, cardAt)
    const whenAt = html.indexOf(EMAIL_STRING_DEFAULTS.when_label, cardAt)

    expect(cardAt).toBeGreaterThan(-1)
    // Inside the card and ahead of the first label — asserting order rather
    // than exact markup, so styling stays free to change.
    expect(titleAt).toBeGreaterThan(cardAt)
    expect(titleAt).toBeLessThan(whenAt)
  })

  it('no longer announces the calendar attachment', async () => {
    // The attachment is visible in the client on its own. Saying so was noise.
    const html = await render()
    expect(html).not.toContain('calendar invite is attached')
  })
})

describe('the plain-text part', () => {
  const props: Parameters<typeof RegistrationConfirmationEmail>[0] = {
    name: 'Jo',
    brand: getEmailBrand('sahaj-atlas'),
    strings: EMAIL_STRING_DEFAULTS,
    details: baseDetails,
  }
  const textOf = async (overrides: Partial<typeof props> = {}) =>
    (await renderEmail(createElement(RegistrationConfirmationEmail, { ...props, ...overrides })))
      .text

  /** The join link is the one fact a text-only reader must be able to act on. */
  it('carries the join link, and no markup', async () => {
    const text = await textOf()
    expect(text).toContain(ONLINE_URL)
    expect(text).not.toMatch(/<[a-z]/i)
  })
})
