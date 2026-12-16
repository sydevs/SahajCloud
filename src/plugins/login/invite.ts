import type { LoginCollectionConfig, LoginDocument } from './types'
import type { CollectionSlug, Payload, PayloadRequest } from 'payload'

import { createElement } from 'react'

import {
  ResponsibilityEmail,
  type ResponsibilityEmailProps,
  responsibilitySubject,
} from '@/emails/ResponsibilityEmail'
import { CONTACT_EMAIL } from '@/lib/contact'
import { weMeditatePreviewUrl } from '@/lib/env'
import { notificationFrequency } from '@/lib/notifications/preferences'
import { adminDocPath, adminPath } from '@/lib/utilities/adminUrl'
import { stripNewlines } from '@/lib/utilities/emailSafeText'
import { hostOf } from '@/lib/utilities/url'
import type { NotificationPreferences } from '@/payload-types'
import { renderEmail } from '@/plugins/email'

import {
  type GrantSummary,
  type ItemDetails,
  type LocaleGrant,
  type PendingInvitation,
  type ResponsibilityItem,
  summarizeGrants,
} from './grantSummary'
import { followLinkUrl, pageLinkUrl } from './links'
import { emailFrom } from './mail'

/**
 * The responsibility email: what a manager was just given, how it is branded,
 * and the links it carries.
 *
 * One sender, the queue (`invitations.ts`), when a manager is assigned
 * something. A create sends nothing — see `suppressCreateMail` in
 * `loginPlugin.ts` — and nor does asking for a sign-in link: that gets a
 * sign-in link, whether or not any email has reached the account before.
 *
 * ⚠ **Every link is the same for an account that has clicked before and one
 * that never has.** Following any of them confirms the address (`reached.ts`),
 * so there is no "Confirm your email" step to offer instead. Page links are
 * reusable for 30 days; a public page is reached through the follow route, so
 * the click is recorded on the way out and the link never expires.
 *
 * ⚠ **One email per project.** Each is branded for, and names only, its own
 * project's part (`summarizeGrants`).
 */

/** Who made the change, as the queue records them. */
export interface Assigner {
  email?: null | string
  id: number | string
  name?: null | string
}

/** One email, ready for `payload.sendEmail` beside its `to`. */
export interface ResponsibilityMail {
  from: string
  html: string
  replyTo?: string
  subject: string
  text: string
}

/**
 * Every responsibility email for one account — one per project it names, or
 * none when everything queued was undone or has finished.
 *
 * The one composition the queue runs, and what the preview script drives.
 */
export async function composeResponsibilityEmails({
  assigner,
  config,
  doc,
  now = new Date(),
  only,
  payload,
  req,
}: {
  assigner?: Assigner
  config: LoginCollectionConfig
  doc: LoginDocument
  now?: Date
  /** List only these — what was assigned since the last email. Omitted, everything held. */
  only?: PendingInvitation
  payload: Payload
  req?: PayloadRequest
}): Promise<ResponsibilityMail[]> {
  const summaries = await summarizeGrants({
    describe: true,
    collection: config.slug as string,
    current: config.project?.(doc) ?? undefined,
    id: doc.id,
    only,
    payload,
    req,
    type: doc.type,
  })
  const links = linkMaker({ config, doc, now, secret: payload.secret })
  const settingsUrl = await links.page('your notification settings', adminPath('/account'), {
    tab: config.notificationsTab,
  })
  // What the reader has chosen, so the email promises the paces they will get.
  const { notificationPreferences } = doc as {
    notificationPreferences?: NotificationPreferences | null
  }
  const paces = {
    registrationEmails: notificationFrequency(notificationPreferences, 'event_registration'),
    verifyEvery: notificationFrequency(notificationPreferences, 'event_verification'),
  }
  const assignerName = assigner?.name?.trim() || undefined
  // Never point a reply back at the reader themselves.
  const replyTo =
    assigner?.email && assigner.email !== doc.email && String(assigner.id) !== String(doc.id)
      ? assigner.email
      : undefined
  const mails: ResponsibilityMail[] = []
  for (const summary of summaries) {
    const project = summary.project ?? 'wemeditate-web'
    const props = await emailProps({
      links,
      name: doc.name || doc.email || '',
      paces,
      project,
      settingsUrl,
      summary,
      assigner: assignerName,
    })
    const subject = responsibilitySubject(props)
    if (!subject) continue
    mails.push({
      from: emailFrom(project, assignerName),
      ...(replyTo ? { replyTo } : {}),
      subject: stripNewlines(subject),
      ...(await renderEmail(createElement(ResponsibilityEmail, props))),
    })
  }
  return mails
}

type Links = ReturnType<typeof linkMaker>

/** The two kinds of link every entry carries, signed for this reader. */
function linkMaker({
  config,
  doc,
  now,
  secret,
}: {
  config: LoginCollectionConfig
  doc: LoginDocument
  now: Date
  secret: string
}) {
  return {
    /** A reusable sign-in on the way to an admin page. */
    page: (label: string, to: string, extra: { tab?: string } = {}) =>
      pageLinkUrl(config, doc.id, { label, to, ...extra }, secret, now),
    /** A public page, through the follow route that records the click. */
    follow: (url: null | string | undefined) =>
      url ? followLinkUrl(config, doc.id, url, secret, now) : Promise.resolve(null),
  }
}

async function emailProps({
  assigner,
  links,
  name,
  paces,
  project,
  settingsUrl,
  summary,
}: {
  assigner?: string
  links: Links
  name: string
  paces: Paces
  project: NonNullable<GrantSummary['project']>
  settingsUrl: string
  summary: GrantSummary
}): Promise<ResponsibilityEmailProps> {
  const of = (collection: string) =>
    summary.responsibilities.find((entry) => entry.collection === collection)?.items ?? []
  const events = of('events')
  const roles = roleSentences(summary.grants)
  const isApp = (item: ResponsibilityItem) => item.details?.kind === 'app'
  const apps = of('clients').filter(isApp)
  const websites = of('clients').filter((item) => !isApp(item))

  return {
    name,
    project,
    assigner,
    classes: events.length > 0 ? await classesProps(events, links, paces) : null,
    regions: await Promise.all(
      of('regions').map(async (item) => ({
        title: item.title,
        classCount: detail(item, 'region')?.classCount ?? null,
        site: item.url ? hostOf(item.url) : null,
        openUrl: await links.page(item.title, adminDocPath('regions', item.id)),
        viewUrl: await links.follow(item.url),
      })),
    ),
    websites: await Promise.all(
      websites.map(async (item) => {
        const site = detail(item, 'website')
        return {
          title: item.title,
          domain: site?.domain ?? null,
          issues: site?.issues ?? ['waiting'],
          guideUrl: await links.page(item.title, adminDocPath('clients', item.id, 'install')),
          mapPage: site?.mapPage?.replace(/^https:\/\//, '') ?? null,
          viewUrl: await links.follow(
            site?.mapPage ?? (site?.domain ? `https://${site.domain}` : null),
          ),
        }
      }),
    ),
    apps: await Promise.all(
      apps.map(async (item) => ({
        title: item.title,
        status: detail(item, 'app')?.status ?? 'waiting',
        guideUrl: await links.page(item.title, adminDocPath('clients', item.id, 'install')),
      })),
    ),
    pages: await Promise.all(
      of('pages').map(async (item) => ({
        title: item.title,
        editUrl: await links.page(item.title, adminDocPath('pages', item.id)),
        viewUrl: await links.follow(previewPageUrl(detail(item, 'page')?.webPath)),
      })),
    ),
    roles,
    openUrl: roles.length > 0 ? await links.page('SahajCloud', landingFor(summary.grants)) : null,
    settingsUrl,
    supportEmail: CONTACT_EMAIL,
  }
}

type Paces = Pick<
  NonNullable<ResponsibilityEmailProps['classes']>,
  'registrationEmails' | 'verifyEvery'
>

async function classesProps(
  events: ResponsibilityItem[],
  links: Links,
  paces: Paces,
): Promise<NonNullable<ResponsibilityEmailProps['classes']>> {
  const described = events.map((item) => ({ item, event: detail(item, 'event') }))
  const sites = new Set(described.map(({ event }) => event?.site ?? null))
  return {
    ...paces,
    registersOnline: described.filter(({ event }) => event?.registersOnline).length,
    created: described.every(({ event }) => event?.created),
    site: sites.size === 1 ? [...sites][0]! : null,
    items: await Promise.all(
      described.map(async ({ event, item }) => ({
        title: item.title,
        schedule: event?.schedule ?? '',
        online: event?.online ?? false,
        location: event?.location ?? '',
        seekers: event?.seekers ?? [],
        flagged: event?.flagged ?? false,
        offMap: event?.offMap ?? null,
        viewUrl: await links.follow(item.url),
        updateUrl: await links.page(item.title, adminDocPath('events', item.id)),
        regionManager: event?.regionManager ?? null,
      })),
    ),
  }
}

/** The item's details, when they are of `kind`. */
function detail<K extends ItemDetails['kind']>(
  item: ResponsibilityItem,
  kind: K,
): Extract<ItemDetails, { kind: K }> | undefined {
  return item.details?.kind === kind
    ? (item.details as Extract<ItemDetails, { kind: K }>)
    : undefined
}

/**
 * A page on the We Meditate site that shows it today. `webUrl` is the site's
 * canonical address, which still serves the old site until the cutover, so the
 * link opens the preview deployment instead (owner decision, 2026-12-04).
 */
function previewPageUrl(webPath: null | string | undefined): null | string {
  if (!webPath) return null
  return new URL(encodeURI(webPath), weMeditatePreviewUrl()).toString()
}

/**
 * What each role lets someone do, in one plain sentence given the language it is
 * held in, and where "Open SahajCloud" lands for it. A role missing from here
 * falls back to its label and to the home page.
 */
const ROLES: Record<string, { landing: CollectionSlug; sentence: (language: string) => string }> = {
  'web-translator': {
    landing: 'pages',
    sentence: (language) => `translate the We Meditate website into ${language}`,
  },
  'meditations-editor': {
    landing: 'meditations',
    sentence: (language) => `add and edit ${language} meditations in the We Meditate app`,
  },
  'path-editor': {
    landing: 'lessons',
    sentence: (language) => `edit the lessons of the Path in the We Meditate app (${language})`,
  },
}

function roleSentences(grants: LocaleGrant[]): string[] {
  return grants.flatMap(({ locale, roles, slugs }) =>
    slugs.map(
      (slug, index) => ROLES[slug]?.sentence(locale) ?? `work as ${roles[index]} (${locale})`,
    ),
  )
}

/** Where "Open SahajCloud" lands: the first role's own list, else the home page. */
function landingFor(grants: LocaleGrant[]): string {
  const collection = grants.flatMap(({ slugs }) => slugs).map((slug) => ROLES[slug]?.landing)[0]
  // `/admin/`, not `/admin`: a signed `to` must sit under `/admin/` (`isAdminPath`).
  return collection ? adminPath(`/collections/${collection}`) : '/admin/'
}
