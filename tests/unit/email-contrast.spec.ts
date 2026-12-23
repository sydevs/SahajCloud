/**
 * Every manager email's text reads at WCAG AA on what it sits on, in every project's
 * brand (owner request, 2026-12-04). The emails are rendered and walked, not their style
 * objects listed: a colour only fails against the surface an ancestor paints, and each
 * text node takes its nearest declared `color`, `background-color`, size and weight.
 *
 * ⚠ **The header is read on its painted stop alone**, `primary`, its `background-color` —
 * `brandTextColor` answers the gradient's other stop, pinned by `email-templates.spec.ts`.
 *
 * ⚠ **A `JSDOM` of its own, not the jsdom environment.** That environment defines
 * `window`, and `getEmailBrand` reads the server env, which refuses to load there.
 */
// @ts-expect-error -- jsdom ships no types, and `@types/jsdom` is not a dependency.
import { JSDOM } from 'jsdom'
import { createElement, type ReactElement } from 'react'
import { describe, expect, it } from 'vitest'

import { BounceNoticeEmail } from '@/emails/BounceNoticeEmail'
import { EventRegistrationEmail } from '@/emails/EventRegistrationEmail'
import { EventVerificationEmail } from '@/emails/EventVerificationEmail'
import { ResponsibilityEmail } from '@/emails/ResponsibilityEmail'
import { SignInLinkEmail } from '@/emails/SignInLinkEmail'
import { SyCentersSyncEmail } from '@/emails/SyCentersSyncEmail'
import { contrastRatio } from '@/lib/branding/themeColors'
import type { ProjectSlug } from '@/payload-types'
import { getSeekerEmailBrand, getEmailBrand, renderEmail } from '@/plugins/email'
import { brandLinkColor, CARD_BACKGROUND } from '@/plugins/email/brand'

/** A rendered email as a browser window would hold it. */
const windowFor = (html: string): Window & typeof globalThis => new JSDOM(html).window

const PROJECTS: ProjectSlug[] = ['sahaj-atlas', 'wemeditate-web', 'wemeditate-app']
const URL = 'https://cloud.test/x?t=1'

const details = {
  title: 'Tuesday class',
  locationLabel: 'Online',
  location: 'https://meet.test/abc',
  schedule: 'Every Tuesday at 19:00',
  breaks: ['Summer break: 1 Aug – 15 Aug'],
  lastVerified: 'Wednesday, 12 March 2026',
  recentRegistrations: 2,
}

const progress = {
  open: [{ key: 'a', label: 'Add a description', detail: 'Seekers like to know what to expect.' }],
  done: [{ key: 'b', label: 'Has a photo' }],
  resolved: 1,
  total: 2,
}

/** One of each manager email, with every optional part filled in. */
function emails(project: ProjectSlug): [string, ReactElement][] {
  const regionManager = { name: 'Rohan', email: 'rm@example.test', region: 'Pune' }
  return [
    [
      'responsibility',
      createElement(ResponsibilityEmail, {
        name: 'Jo',
        project,
        assigner: 'Anna',
        classes: {
          created: false,
          site: 'lyon.test',
          registersOnline: 1,
          registrationEmails: 'Daily',
          verifyEvery: '3 Months',
          items: [
            {
              title: 'Lyon',
              schedule: 'Tuesdays',
              online: false,
              location: '1 Rue Test',
              seekers: [],
              flagged: true,
              offMap: 'draft',
              viewUrl: null,
              updateUrl: URL,
              regionManager,
            },
          ],
        },
        regions: [{ title: 'Lyon', classCount: 3, site: 'lyon.test', openUrl: URL, viewUrl: URL }],
        websites: [
          {
            type: 'website',
            title: 'Lyon',
            domain: 'lyon.test',
            issues: ['waiting'],
            guideUrl: URL,
            mapPage: 'lyon.test/classes',
            viewUrl: URL,
          },
          {
            type: 'website',
            title: 'Paris',
            domain: 'paris.test',
            issues: [],
            guideUrl: `${URL}2`,
            mapPage: null,
            viewUrl: URL,
          },
        ],
        pages: [{ title: 'Home', editUrl: URL, viewUrl: URL }],
        roles: ['translate the website', 'edit meditations'],
        openUrl: URL,
        settingsUrl: URL,
        supportEmail: 'help@example.test',
      }),
    ],
    ...(['due', 'escalated', 'urgent', 'expired'] as const).map((level): [string, ReactElement] => [
      `verification (${level})`,
      createElement(EventVerificationEmail, {
        name: 'Jo',
        eventTitle: details.title,
        verifyUrl: URL,
        updateUrl: URL,
        eventUrl: URL,
        level,
        audience: 'manager',
        deadline: 'Saturday, 19 July 2026',
        sinceLastVerified: '3 months',
        details,
        listingProgress: progress,
        regionManager,
        project,
      }),
    ]),
    [
      'verification (complete listing, region manager)',
      createElement(EventVerificationEmail, {
        name: 'Jo',
        eventTitle: details.title,
        verifyUrl: URL,
        updateUrl: URL,
        level: 'escalated',
        audience: 'region',
        sinceLastVerified: '3 months',
        details,
        regionName: 'Pune',
        eventManager: { name: 'Priya', contacts: [{ label: 'Email', value: 'p@example.test' }] },
        project,
      }),
    ],
    [
      'registration notice',
      createElement(EventRegistrationEmail, {
        recipientName: 'Jo',
        eventTitle: details.title,
        registrantName: 'Sam',
        registrantEmail: 'sam@example.test',
        startDate: 'Tuesday, 3 March 2026',
        answers: [{ label: 'Phone', value: '+44 123' }],
        signupsUrl: URL,
        project,
      }),
    ],
    [
      'sign-in link',
      createElement(SignInLinkEmail, {
        name: 'Jo',
        project,
        signInUrl: URL,
        validFor: '15 minutes',
      }),
    ],
    [
      'bounce notice',
      createElement(BounceNoticeEmail, {
        name: 'Jo',
        project,
        bounced: { email: 'x@example.test', name: 'Maria', url: URL },
        items: [{ collection: 'events', title: 'Lyon', url: URL }],
        region: 'Pune',
        supportEmail: 'help@example.test',
      }),
    ],
    [
      'SYCenters sync report',
      createElement(SyCentersSyncEmail, {
        brand: getEmailBrand(project),
        dryRun: false,
        added: 3,
        updated: 1,
        restored: 1,
        removed: [{ reason: 'gone from SYCenters', count: 1 }],
        upToDate: 9,
        adopted: 2,
        deletedByHand: 1,
        managedState: { Karnataka: 3, Kerala: 1 },
        newStates: ['Maharashtra'],
        newCities: ['Pune', 'Nashik'],
        listUrls: { added: URL, updated: URL },
        failed: [{ id: 10, name: 'Nowhere:Hall', reason: 'no town near its pin' }],
        noLocation: [{ id: 11, name: 'Somewhere:School' }],
        classesUrl: URL,
      }),
    ],
  ]
}

interface Painted {
  color: string
  background: string
  large: boolean
  text: string
}

/** Every visible run of text, with the colours and size a client would draw it in. */
function paintedText(html: string): Painted[] {
  const window = windowFor(html)
  const doc = window.document
  const found: Painted[] = []
  const walker = doc.createTreeWalker(doc.body, window.NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent?.trim()
    const element = node.parentElement
    if (!text || !element || hidden(element)) continue
    const size = parseFloat(inherited(element, (style) => style.fontSize) ?? '16px')
    const weight = inherited(element, (style) => style.fontWeight) ?? '400'
    const bold =
      weight === 'bold' || Number(weight) >= 700 || /^(STRONG|B|H\d)$/.test(element.tagName)
    found.push({
      color: hex(inherited(element, (style) => style.color) ?? 'rgb(0, 0, 0)'),
      background: hex(inherited(element, (style) => style.backgroundColor) ?? 'rgb(255, 255, 255)'),
      // WCAG's large text: 24px, or 18.66px bold.
      large: size >= 24 || (bold && size >= 18.66),
      text,
    })
  }
  return found
}

/** The nearest declared value, walking up from `element`. */
function inherited(
  element: Element,
  read: (style: CSSStyleDeclaration) => string,
): string | undefined {
  for (let at: Element | null = element; at; at = at.parentElement) {
    const value = read((at as HTMLElement).style)
    if (value && value !== 'transparent') return value
  }
  return undefined
}

/** The inbox preview line, which React Email hides from the body. */
function hidden(element: Element): boolean {
  for (let at: Element | null = element; at; at = at.parentElement) {
    if ((at as HTMLElement).style?.display === 'none') return true
  }
  return false
}

/** `rgb(r, g, b)` (how jsdom reads a declared colour back) as `#rrggbb`. */
function hex(color: string): string {
  if (color.startsWith('#')) return color
  const channels = color.match(/\d+/g)?.slice(0, 3).map(Number)
  if (!channels || channels.length < 3) throw new Error(`Unreadable colour: ${color}`)
  return `#${channels.map((value) => value.toString(16).padStart(2, '0')).join('')}`
}

describe.each(PROJECTS)('manager email contrast, %s brand', (project) => {
  it.each(emails(project))('%s: every line reads at WCAG AA', async (_, element) => {
    const { html } = await renderEmail(element)
    const painted = paintedText(html)

    expect(painted.length).toBeGreaterThan(5)
    const failing = painted
      .map((line) => ({ ...line, ratio: contrastRatio(line.color, line.background) }))
      .filter((line) => line.ratio < (line.large ? 3 : 4.5))
      .map(
        ({ background, color, ratio, text }) =>
          `${ratio.toFixed(2)} ${color} on ${background}: ${text}`,
      )
    expect(failing).toEqual([])
  })

  it.each(emails(project))('%s: every link declares its colour', async (_, element) => {
    // An undeclared link takes the client's own blue, which no check here sees.
    const { html } = await renderEmail(element)
    const doc = windowFor(html).document

    const bare = [...doc.querySelectorAll('a')]
      .filter((link) => link.textContent?.trim() && !hidden(link))
      .filter((link) => !link.style.color)
      .map((link) => link.textContent)
    expect(bare).toEqual([])
  })
})

describe('brandLinkColor', () => {
  it.each([
    ...PROJECTS.map((project): [string, Parameters<typeof brandLinkColor>[0]] => [
      project,
      getEmailBrand(project).colors,
    ]),
    // Service palettes are a client's own choice: a pale one must still yield a readable link.
    ['a pale yellow service', { primary: '#ffff00', dark: '#ffe066', light: '#ffffe0' }],
    ['a near-white service', { primary: '#f8f8f8', dark: '#eeeeee', light: '#ffffff' }],
  ])('reads at 4.5:1 on the card and on white for %s', (_, colors) => {
    const link = brandLinkColor(colors)

    expect(contrastRatio(link, CARD_BACKGROUND)).toBeGreaterThanOrEqual(4.5)
    expect(contrastRatio(link, '#ffffff')).toBeGreaterThanOrEqual(4.5)
  })

  it('keeps a brand’s own shade where it already reads', () => {
    const atlas = getEmailBrand('sahaj-atlas').colors

    expect(brandLinkColor(atlas)).toBe(atlas.dark)
  })

  it('draws a service’s links in its own colour, not the Atlas fallback', () => {
    const brand = getSeekerEmailBrand({
      color1: '#7a1fa2',
      color2: null,
      logo: null,
      title: 'Lyon',
    })

    expect(brand.linkColor).toBe('#7a1fa2')
  })
})
