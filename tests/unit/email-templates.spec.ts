/**
 * Unit tests for the React Email transactional templates.
 *
 * Pure render contract — no Payload bootstrap, no DB. Asserts each template
 * places the links it is handed and carries its project's brand.
 *
 * ⚠ The URLs below are INPUTS, deliberately not a real route: nothing here can
 * tell you whether a shape is one Payload will route — a wrong URL round-trips
 * just as happily as a right one, which is how #320 survived.
 *
 * The same holds for `ResponsibilityEmail`'s entries: their titles and links
 * are inputs here, and `manager-invite.spec.ts` is what proves the composer
 * produces them.
 */
import { createElement } from 'react'
import { describe, expect, it } from 'vitest'

import { brandTextColor } from '@/emails/EmailLayout'
import { EventImportSummaryEmail } from '@/emails/EventImportSummaryEmail'
import { buildReplyBody, EventRegistrationEmail } from '@/emails/EventRegistrationEmail'
import {
  type ClassEntry,
  ResponsibilityEmail,
  type ResponsibilityEmailProps,
  responsibilitySubject,
  type WebsiteEntry,
} from '@/emails/ResponsibilityEmail'
import { SignInLinkEmail } from '@/emails/SignInLinkEmail'
import { buildUserMessageDetails, UserMessageEmail } from '@/emails/UserMessageEmail'
import { getEmailBrand, renderEmail } from '@/plugins/email'

/** The rendered HTML alone, so a change to `renderEmail`'s return shape is a one-line fix. */
const renderHtml = async (element: Parameters<typeof renderEmail>[0]) =>
  (await renderEmail(element)).html

const responsibility = (props: Partial<ResponsibilityEmailProps>): ResponsibilityEmailProps => ({
  name: 'Jo',
  project: 'sahaj-atlas',
  classes: null,
  regions: [],
  websites: [],
  pages: [],
  roles: [],
  openUrl: null,
  settingsUrl: 'https://cloud.test/x?t=settings',
  supportEmail: 'help@example.test',
  ...props,
})

const classEntry = (title: string, overrides: Partial<ClassEntry> = {}): ClassEntry => ({
  title,
  schedule: 'Tuesdays at 19:00',
  online: false,
  location: '1 Rue Test',
  seekers: [],
  flagged: false,
  offMap: null,
  viewUrl: `https://cloud.test/x?t=view-${title}`,
  updateUrl: `https://cloud.test/x?t=update-${title}`,
  regionManager: { email: 'rm@example.test', name: 'Jean', region: 'Lyon' },
  ...overrides,
})

const classes = (items: ClassEntry[], created = false): ResponsibilityEmailProps['classes'] => ({
  items,
  created,
  site: null,
  registersOnline: items.length,
  registrationEmails: 'Daily',
  verifyEvery: '3 Months',
})

const region = (title: string) => ({
  title,
  classCount: 4,
  site: null,
  openUrl: `https://cloud.test/x?t=open-${title}`,
  viewUrl: `https://cloud.test/x?t=map-${title}`,
})

const count = (haystack: string, needle: string) => haystack.split(needle).length - 1

describe('ResponsibilityEmail', () => {
  it('tells a class’s contact person, in plain words, who listed them and for what', async () => {
    const { text } = await renderEmail(
      createElement(
        ResponsibilityEmail,
        responsibility({ assigner: 'Anna Schmidt', classes: classes([classEntry('Lyon')], true) }),
      ),
    )

    // The wording is the contract here (owner decision, 2026-12-04): "contact
    // person", never "manager", for a reader who may not know the Atlas.
    expect(text).toContain(
      'Anna Schmidt has added a Sahaja Yoga class to the class map and listed you as the contact person.',
    )
  })

  it('links each class to the map, to its details, and to its region manager', async () => {
    const item = classEntry('Lyon')
    const html = await renderHtml(
      createElement(ResponsibilityEmail, responsibility({ classes: classes([item]) })),
    )

    expect(html).toContain(item.viewUrl!)
    expect(html).toContain(item.updateUrl)
    // Asking the region manager comes before doing it yourself (owner decision, 2026-12-04).
    expect(html.indexOf('mailto:rm@example.test?subject=About%20Lyon')).toBeLessThan(
      html.indexOf(item.updateUrl),
    )
  })

  it('gives no map link to a class that is not on the map', async () => {
    const item = classEntry('Draft', { offMap: 'draft', viewUrl: null })
    const html = await renderHtml(
      createElement(ResponsibilityEmail, responsibility({ classes: classes([item]) })),
    )

    expect(html).toContain(item.updateUrl)
    expect(html).not.toContain('t=view-')
    expect(html).toContain('still needs to be published')
  })

  it('gives every class its own card and links, however many there are', async () => {
    const items = Array.from({ length: 6 }, (_, i) => classEntry(`Class ${i}`))
    const html = await renderHtml(
      createElement(ResponsibilityEmail, responsibility({ classes: classes(items) })),
    )

    for (const item of items) expect(html, item.title).toContain(item.updateUrl)
    expect(count(html, 'mailto:rm@example.test')).toBe(items.length)
  })

  it('promises the paces the reader chose, and online sign-up only where the map takes it', async () => {
    const text = async (paces: Partial<NonNullable<ResponsibilityEmailProps['classes']>>) =>
      (
        await renderEmail(
          createElement(
            ResponsibilityEmail,
            responsibility({
              classes: { ...classes([classEntry('A'), classEntry('B')])!, ...paces },
            }),
          ),
        )
      ).text

    const chosen = await text({ registrationEmails: 'Weekly', verifyEvery: '6 Months' })
    expect(chosen).toContain('once a week')
    expect(chosen).toContain('Every 6 months')

    const oneOfTwo = await text({ registersOnline: 1 })
    expect(oneOfTwo).toContain('register online for 1 of these classes')

    const external = await text({ registersOnline: 0 })
    expect(external).not.toContain('register')
  })

  /** One heading per kind, and the card's own is never a repeat of the first. */
  it('heads each kind once when it names several', async () => {
    const single = await renderHtml(
      createElement(ResponsibilityEmail, responsibility({ classes: classes([classEntry('A')]) })),
    )
    const mixed = await renderHtml(
      createElement(
        ResponsibilityEmail,
        responsibility({
          classes: classes([classEntry('A')]),
          pages: [{ title: 'Home', editUrl: 'https://cloud.test/x?t=edit', viewUrl: null }],
        }),
      ),
    )

    // The class section leads both, so a card heading copied from it would repeat it.
    expect(count(single, 'Your Sahaja Yoga class<')).toBe(1)
    expect(count(mixed, 'Your Sahaja Yoga class<')).toBe(1)
  })

  it('leads the subject with the widest thing it names', () => {
    const subject = responsibilitySubject(
      responsibility({ classes: classes([classEntry('A')]), regions: [region('Lyon')] }),
    )

    expect(subject).toContain('Lyon')
  })

  it('links a region, a website and a page to where each is opened and seen', async () => {
    const html = await renderHtml(
      createElement(
        ResponsibilityEmail,
        responsibility({
          regions: [region('Lyon')],
          websites: [
            {
              type: 'website',
              title: 'Lyon site',
              domain: 'lyon.test',
              issues: ['waiting'],
              guideUrl: 'https://cloud.test/x?t=guide',
              mapPage: 'lyon.test/classes',
              viewUrl: 'https://cloud.test/x?t=site',
            },
          ],
          pages: [
            {
              title: 'Home',
              editUrl: 'https://cloud.test/x?t=edit',
              viewUrl: 'https://web.test/home',
            },
          ],
        }),
      ),
    )

    for (const url of [
      't=open-Lyon',
      't=map-Lyon',
      't=guide',
      't=site',
      'mailto:help@example.test',
      't=edit',
      'https://web.test/home',
    ]) {
      expect(html, url).toContain(url)
    }
  })

  it('gives an app its own status, and no page', async () => {
    const guideUrl = 'https://cloud.test/x?t=app-guide'
    const html = (issues: WebsiteEntry['issues']) =>
      renderHtml(
        createElement(
          ResponsibilityEmail,
          responsibility({
            websites: [
              {
                type: 'app',
                title: 'Lyon app',
                domain: null,
                issues,
                guideUrl,
                mapPage: null,
                viewUrl: null,
              },
            ],
          }),
        ),
      )

    const waiting = await html(['waiting'])
    expect(waiting).toContain('Lyon app')
    expect(waiting).toContain(guideUrl)
    expect(waiting).not.toContain('Map page')
    expect(waiting).toContain('No one has opened the map in the app yet')
    expect(await html([])).toContain('Opened in your app')
  })

  it('puts each of a website’s issues on its own line', async () => {
    const status = (issues: WebsiteEntry['issues']) =>
      renderHtml(
        createElement(
          ResponsibilityEmail,
          responsibility({
            websites: [
              {
                type: 'website',
                title: 'Lyon site',
                domain: 'lyon.test',
                issues,
                guideUrl: 'https://cloud.test/x?t=guide',
                mapPage: null,
                viewUrl: null,
              },
            ],
          }),
        ),
      )

    // "What happens next" is a list of its own, so count what the issues add to it:
    // a <br> list, never a nested <ul>, which Outlook mangles inside a table cell.
    const items = async (issues: WebsiteEntry['issues']) =>
      (await status(issues)).match(/<li/g)?.length ?? 0
    expect((await items(['room', 'search'])) - (await items([]))).toBe(0)

    const html = await status(['room', 'search'])
    expect(html).toContain('too small for visitors to browse')
    expect(html).toContain('can’t read part of it')
    expect(await status([])).toContain('Found on your site')
  })

  it('leaves out who seekers can reach when the listing shows nobody', async () => {
    const html = (seekers: string[]) =>
      renderHtml(
        createElement(
          ResponsibilityEmail,
          responsibility({ classes: classes([classEntry('A', { seekers })]) }),
        ),
      )

    expect(await html([])).not.toContain('Seekers can reach')
    expect(await html(['Ana', '+33 1'])).toMatch(/Ana<br\/?>\+33 1/)
  })

  it('names nothing without a class, region, website, page or role', () => {
    expect(responsibilitySubject(responsibility({}))).toBeNull()
    expect(responsibilitySubject(responsibility({ roles: ['edit meditations'] }))).not.toBeNull()
  })

  it('links the footer to the reader’s email settings', async () => {
    const html = await renderHtml(
      createElement(ResponsibilityEmail, responsibility({ roles: ['edit meditations'] })),
    )

    expect(html).toContain('t=settings')
  })
})

describe('brand configurability', () => {
  const props = responsibility({ roles: ['edit meditations'] })

  it('renders a different product name + primary color per project', async () => {
    const web = await renderHtml(
      createElement(ResponsibilityEmail, { ...props, project: 'wemeditate-web' }),
    )
    const atlas = await renderHtml(
      createElement(ResponsibilityEmail, { ...props, project: 'sahaj-atlas' }),
    )

    const webBrand = getEmailBrand('wemeditate-web')
    const atlasBrand = getEmailBrand('sahaj-atlas')

    // Each render carries its own brand...
    expect(web).toContain(webBrand.productName) // "WeMeditate Web"
    expect(web).toContain(webBrand.colors.primary) // "#F07855"
    expect(atlas).toContain(atlasBrand.productName) // "Sahaj Atlas"
    expect(atlas).toContain(atlasBrand.colors.primary) // "#2b6db5"

    // ...and no other project's brand bleeds in.
    expect(web).not.toContain(atlasBrand.productName)
    expect(atlas).not.toContain(webBrand.productName)
    expect(web).not.toBe(atlas)
  })

  it('defaults to wemeditate-web when no project is passed', async () => {
    const html = await renderHtml(
      createElement(SignInLinkEmail, {
        name: 'Jo',
        signInUrl: 'https://cloud.test/x?t=1',
        validFor: '15 minutes',
      }),
    )
    expect(html).toContain(getEmailBrand('wemeditate-web').productName)
  })
})

describe('EventRegistrationEmail', () => {
  const props = {
    recipientName: 'Anna',
    eventTitle: 'Morning Meditation',
    registrantName: 'Sam Seeker',
    registrantEmail: 'sam@example.com',
    startDate: 'Saturday, 19 July 2026',
    answers: [
      { label: 'Question A?', value: 'A friend recommended it' },
      { label: 'Question B?', value: 'Is parking available?' },
    ],
    signupsUrl: 'https://cloud.test/x?t=signups',
  }

  it('renders the recipient, registrant, start date, answers, and both links', async () => {
    const html = await renderHtml(createElement(EventRegistrationEmail, props))

    expect(html).toContain('Anna')
    expect(html).toContain('Morning Meditation')
    expect(html).toContain('Sam Seeker')
    expect(html).toContain('Saturday, 19 July 2026')
    // Forwarded registrant answers.
    expect(html).toContain('Question A?')
    expect(html).toContain('A friend recommended it')
    expect(html).toContain('Question B?')
    expect(html).toContain('Is parking available?')
    // Reply is a pre-filled mailto; the other signs in to the signups.
    expect(html).toContain('mailto:sam@example.com?subject=')
    expect(html).toContain(props.signupsUrl)
    // Branded for the Sahaj Atlas project (a manager notice, not client mail).
    expect(html).toContain(getEmailBrand('sahaj-atlas').productName)
  })

  it('greets neutrally with no recipient name', async () => {
    const html = await renderHtml(
      createElement(EventRegistrationEmail, { ...props, recipientName: null }),
    )
    // React Email inserts `<!-- -->` markers between adjacent text nodes. Strip
    // them so the greeting reads as one string.
    expect(html.replace(/<!-- -->/g, '')).toContain('Hello there')
    expect(html).not.toContain('Anna')
  })

  it('omits the start date and the answers when neither is supplied', async () => {
    const html = await renderHtml(
      createElement(EventRegistrationEmail, { ...props, startDate: null, answers: [] }),
    )
    expect(html).not.toContain('Saturday, 19 July 2026')
    expect(html).not.toContain('Question A?')
  })

  /**
   * A repeat signup folds into the registration the sender already held
   * (`mergeRepeatRegistration`), so the manager of a weekly class would
   * otherwise read "has signed up" each time a registrant corrects an answer.
   */
  it('words an update as one', async () => {
    const html = await renderHtml(
      createElement(EventRegistrationEmail, { ...props, isUpdate: true }),
    )
    const flat = html.replace(/<!-- -->/g, '')

    expect(flat).toContain('has updated their signup for')
    expect(flat).not.toContain('has signed up for')
  })

  /**
   * The wording is the whole difference, which is what makes this one template
   * rather than two.
   */
  it('keeps the facts, the answers and both links in the update state', async () => {
    const html = await renderHtml(
      createElement(EventRegistrationEmail, { ...props, isUpdate: true }),
    )

    for (const fragment of [
      'Saturday, 19 July 2026',
      'Question A?',
      'A friend recommended it',
      'mailto:sam@example.com?subject=',
      props.signupsUrl,
    ]) {
      expect(html, `an update should carry ${fragment}`).toContain(fragment)
    }
  })
})

describe('buildReplyBody', () => {
  it('greets the registrant and quotes the event, start date, and answers', () => {
    const body = buildReplyBody({
      registrantName: 'Sam',
      eventTitle: 'Morning Meditation',
      startDate: 'Saturday, 19 July 2026',
      answers: [{ label: 'Question A?', value: 'A friend' }],
    })

    expect(body).toContain('Hello Sam,')
    // A quoted recap the seeker sees in the reply chain: facts block, a blank
    // quoted separator, then the question on its own line above its answer.
    expect(body).toContain('> Your registration for Morning Meditation')
    expect(body).toContain('> Start date: Saturday, 19 July 2026')
    expect(body).toContain('\n>\n')
    expect(body).toContain('> Question A?')
    expect(body).toContain('> A friend')
  })

  it('omits the start-date and answer lines when they are absent', () => {
    const body = buildReplyBody({
      registrantName: 'Sam',
      eventTitle: 'Morning Meditation',
      startDate: null,
      answers: [],
    })

    expect(body).toContain('> Your registration for Morning Meditation')
    expect(body).not.toContain('Start date')
    // Only the facts block — no answer separators.
    expect(body).not.toContain('\n>\n')
  })
})

describe('buildUserMessageDetails', () => {
  it('renders every supplied context key, in a stable order', () => {
    const details = buildUserMessageDetails({
      clientName: 'Atlas Widget',
      receivedAt: '2026-08-03T09:30:00.000Z',
      context: {
        locale: 'de',
        path: '/events/berlin',
        hostUrl: 'https://atlas.example.org/embed',
        error: 'TypeError: x is not a function',
        userAgent: 'Mozilla/5.0 (X11)',
      },
    })

    expect(details.map((detail) => detail.label)).toEqual([
      'Sent from',
      'Locale',
      'Path',
      'Host page',
      'Error',
      'User agent',
      'Received',
    ])
    expect(details[0]).toEqual({ label: 'Sent from', value: 'Atlas Widget' })
    expect(details[3]).toEqual({ label: 'Host page', value: 'https://atlas.example.org/embed' })
  })

  it('omits a row for every key the caller did not send', () => {
    // The minimal `{ message, turnstileToken }` body — only what the server
    // itself knows survives. A caller sending fewer keys must not produce a
    // table of empty rows, which is the whole reason this is a filter.
    const details = buildUserMessageDetails({
      clientName: 'Atlas Widget',
      receivedAt: '2026-08-03T09:30:00.000Z',
    })

    expect(details.map((detail) => detail.label)).toEqual(['Sent from', 'Received'])
  })

  it('treats a blank or whitespace-only value as absent', () => {
    const details = buildUserMessageDetails({
      clientName: 'Atlas Widget',
      receivedAt: '2026-08-03T09:30:00.000Z',
      context: { locale: '', path: '   ', hostUrl: 'https://atlas.example.org' },
    })

    expect(details.map((detail) => detail.label)).toEqual(['Sent from', 'Host page', 'Received'])
  })
})

describe('UserMessageEmail', () => {
  const details = [
    { label: 'Sent from', value: 'Atlas Widget' },
    { label: 'Path', value: '/events/berlin' },
  ]
  // Resolved by the send helper and passed in, so the `From` display name and
  // the rendered body cannot drift apart.
  const brand = getEmailBrand()

  const answers = [
    { label: 'What went wrong?', value: 'The venue for this class closed last month.' },
    { label: 'Which venue?', value: 'Berlin Mitte' },
  ]

  it('renders every answer under its own label, the sender address, and every detail row', async () => {
    const html = await renderHtml(
      createElement(UserMessageEmail, {
        answers,
        senderEmail: 'seeker@example.com',
        subject: 'Issue report',
        details,
        brand,
      }),
    )

    expect(html).toContain('Issue report')
    expect(html).toContain('What went wrong?')
    expect(html).toContain('The venue for this class closed last month.')
    expect(html).toContain('Which venue?')
    expect(html).toContain('Berlin Mitte')
    expect(html).toContain('seeker@example.com')
    expect(html).toContain('mailto:seeker@example.com')
    expect(html).toContain('Atlas Widget')
    expect(html).toContain('/events/berlin')
  })

  it('gives no answer its own `Message` heading', async () => {
    // The section is gone: every answer is a sibling row, whatever its field
    // was named. A heading would re-privilege the one key this template used to
    // build its whole body from (#832).
    const html = await renderHtml(
      createElement(UserMessageEmail, {
        answers: [{ label: 'Your message', value: 'Hello.' }],
        subject: 'Issue report',
        details: [],
        brand,
      }),
    )

    expect(html).toContain('Your message')
    expect(html).toContain('Hello.')
    expect(html).not.toContain('>Message<')
  })

  it('renders an answer value as text, never as an anchor', async () => {
    // Submitter-chosen text reaching a renderer. A manager-written row is not
    // URL-scanned at intake (`URL_EXEMPT_KEYS`), so escaping is the only guard.
    const html = await renderHtml(
      createElement(UserMessageEmail, {
        answers: [{ label: 'Details', value: '<script>x</script> see evil.example.com' }],
        subject: 'Issue report',
        details: [],
        brand,
      }),
    )

    expect(html).not.toContain('<script>')
    expect(html).not.toContain('href="http://evil.example.com"')
    expect(html).toContain('evil.example.com')
  })

  it('says the message is unanswerable when no address was supplied', async () => {
    const html = await renderHtml(
      createElement(UserMessageEmail, {
        answers: [{ label: 'Details', value: 'Something went wrong on the map page.' }],
        subject: 'Issue report',
        details,
        brand,
      }),
    )

    expect(html).toContain('Something went wrong on the map page.')
    // No sender → no mailto anywhere, and the copy says so rather than
    // inviting a reply that would go nowhere.
    expect(html).not.toContain('mailto:')
    expect(html).toContain('no way to reply')
  })

  it('drops the details block entirely when there is nothing to show', async () => {
    const html = await renderHtml(
      createElement(UserMessageEmail, {
        answers: [{ label: 'What happened?', value: 'A message with no context at all.' }],
        subject: 'Issue report',
        details: [],
        brand,
      }),
    )

    expect(html).toContain('A message with no context at all.')
    expect(html).not.toContain('Details')
  })

  it('renders whatever brand it is handed', async () => {
    const html = await renderHtml(
      createElement(UserMessageEmail, {
        answers: [{ label: 'Details', value: 'Branding check message body.' }],
        subject: 'Message',
        details: [],
        brand: getEmailBrand('sahaj-atlas'),
      }),
    )

    expect(html).toContain(getEmailBrand('sahaj-atlas').productName)
  })

  it('previews the longest answer, not the first', async () => {
    // A form's first block is almost always its Email field, so picking by
    // position made every inbox preview the sender's own address — which is
    // already the `Reply-To` and already two lines into the body.
    //
    // `<Preview>` renders nothing at all for an empty string, so the assertion
    // names the preview element: a bare `toContain` would pass on the answer
    // row alone, and would not notice which answer was chosen.
    const html = await renderHtml(
      createElement(UserMessageEmail, {
        answers: [
          { label: 'Your email', value: 'seeker@example.com' },
          { label: 'What went wrong?', value: 'The pin is in the sea.' },
          { label: 'Contact me', value: 'No' },
        ],
        subject: 'Issue report',
        details: [],
        brand,
      }),
    )

    expect(html).toContain('data-skip-in-text="true">The pin is in the sea.')
    expect(html).not.toContain('data-skip-in-text="true">seeker@example.com')
  })
})

describe('EventImportSummaryEmail', () => {
  const props = {
    brand: getEmailBrand('sahaj-atlas'),
    targetName: 'Germany',
    created: 12,
    duplicates: 2,
    errors: 1,
    importUrl: 'https://cloud.sydevelopers.com/admin/collections/imports/42',
  }

  it('counts each outcome and links to the import alone', async () => {
    const html = await renderHtml(createElement(EventImportSummaryEmail, props))

    expect(html).toContain('12 classes ready to review in Germany')
    expect(html).toContain('2 rows')
    expect(html).toContain('1 row')
    expect(html.match(/href="https:\/\/cloud\.sydevelopers\.com\/admin[^"]*"/g)).toEqual([
      'href="https://cloud.sydevelopers.com/admin/collections/imports/42"',
    ])
  })

  it('leaves out a count of nothing, and asks for attention when nothing was created', async () => {
    const html = await renderHtml(
      createElement(EventImportSummaryEmail, { ...props, created: 0, duplicates: 0 }),
    )

    expect(html).toContain('Your class import needs attention')
    expect(html).not.toContain('Duplicates skipped')
    expect(html).not.toContain('New city regions')
  })

  it('counts the city regions the run created', async () => {
    const html = await renderHtml(
      createElement(EventImportSummaryEmail, { ...props, newCities: 3 }),
    )
    expect(html).toContain('New city regions')
  })
})

/**
 * A service picks its own two gradient stops, and the header title and filled
 * buttons sit on them. Until #1110 both were white outright, so a pale brand
 * shipped white-on-pale to every registrant it mailed.
 *
 * ⚠ **The brand colours themselves are never changed** — only the text on them.
 */
describe('text on a brand gradient', () => {
  it('reads the worse of the two stops', () => {
    // A service's own pale yellow: white clears neither stop.
    expect(brandTextColor({ dark: '#997a00', light: '#ffffe0', primary: '#ffff00' })).toBe(
      '#000000',
    )
    // Dark at both ends, which is where white survives.
    expect(brandTextColor({ dark: '#0d3b3e', light: '#2f7f84', primary: '#1E6C71' })).toBe(
      '#ffffff',
    )
  })

  it('lets a pale light stop take white off a dark primary', () => {
    // White reads on `#1E6C71` alone, and vanishes at 1.02 on `#ffffe0`; black
    // reads over the whole gradient at 3.44.
    expect(brandTextColor({ dark: '#0d3b3e', light: '#ffffe0', primary: '#1E6C71' })).toBe(
      '#000000',
    )
  })

  it('expands a short hex before reading it', () => {
    // ⚠ `colorField`'s validator accepts `#ff0`. Read as six digits it is NaN,
    // which answers white — the defect this rule exists to prevent.
    expect(brandTextColor({ dark: '#997a00', light: '#ffffe0', primary: '#ff0' })).toBe('#000000')
  })

  it('picks black on the We Meditate brands and white on the Atlas’s', () => {
    // The Atlas blue was darkened so white passes WCAG and APCA on both stops
    // (owner decision, 2026-12-04); the We Meditate pair stay light enough for black.
    expect(brandTextColor(getEmailBrand('wemeditate-web').colors)).toBe('#000000')
    expect(brandTextColor(getEmailBrand('wemeditate-app').colors)).toBe('#000000')
    expect(brandTextColor(getEmailBrand('sahaj-atlas').colors)).toBe('#ffffff')
  })

  it('takes the colour that reads where Outlook drops the gradient', () => {
    // ⚠ Both sites set `primary` as `backgroundColor` beneath the gradient's
    // `backgroundImage`, and Outlook desktop paints only the first. So a
    // service with a dark primary under a pale light stop must get the colour
    // that reads on `#1E6C71` alone, not the one the unpainted light stop would pick.
    expect(brandTextColor({ dark: '#0d3b3e', light: '#5e98ba', primary: '#1E6C71' })).toBe(
      '#ffffff',
    )
  })

  it('is what the header title and the filled button are painted with', async () => {
    const brand = getEmailBrand('sahaj-atlas')
    const { html } = await renderEmail(
      createElement(SignInLinkEmail, {
        name: 'Jo',
        project: 'sahaj-atlas',
        signInUrl: 'https://cloud.test/x?t=1',
        validFor: '15 minutes',
      }),
    )

    // Wired, not merely available: both sites take the rule's answer for this
    // project's own gradient, so neither can drift back to a constant.
    expect(html.match(/color:#(000000|ffffff)/g)).toContain(`color:${brandTextColor(brand.colors)}`)
  })
})
