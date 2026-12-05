import type { CSSProperties, ReactNode } from 'react'

import { Fragment } from 'react'
import { Link, Text } from 'react-email'

import { mailtoHref } from '@/lib/utilities/mailto'
import type { ProjectSlug } from '@/payload-types'
import { getEmailBrand } from '@/plugins/email'

import {
  ActionList,
  type CardDetail,
  classDetails,
  DetailCard,
  type EmailAction,
  EmailLayout,
  NextSteps,
  SectionHeading,
  styles,
} from './EmailLayout'

/** One class the reader was made the contact person for. */
export interface ClassEntry {
  title: string
  schedule: string
  online: boolean
  location: string
  /** What a seeker can reach on the listing, or `null` for no phone or email. */
  seekers: null | string
  /** Visitors had reported it missing before it was given to the reader. */
  flagged: boolean
  /** Why it is not on the map, when it is not. */
  offMap: 'draft' | 'expired' | null
  /** The pass-through to its public page, or `null` while it is not on the map. */
  viewUrl: null | string
  updateUrl: string
  /** Who to email about a mistake, and the region they look after. */
  regionManager: null | { email: string; name: string; region: string }
}

export interface RegionEntry {
  title: string
  /** Classes on the map across the region, or `null` when it could not be counted. */
  classCount: null | number
  /** The host its map page is on. */
  site: null | string
  openUrl: string
  viewUrl: null | string
}

export interface WebsiteEntry {
  title: string
  domain: null | string
  installed: boolean
  guideUrl: string
  /** The page the map is meant to be on, as the reader would type it, or `null` before one is chosen. */
  mapPage: null | string
  /** The pass-through to that page — or, with no page chosen, to the site itself. */
  viewUrl: null | string
}

export interface PageEntry {
  title: string
  editUrl: string
  viewUrl: null | string
}

export interface ResponsibilityEmailProps {
  /** Recipient display name (falls back to email upstream). */
  name: string
  project: ProjectSlug
  /** Who made the change, when a person did. */
  assigner?: string
  classes: null | {
    items: ClassEntry[]
    /** Every class was created in the save that named the reader. */
    created: boolean
    /** The one site every class is on, or `null` when they differ or it is unknown. */
    site: null | string
    /** How many of them take sign-ups on the map. */
    registersOnline: number
    /** The reader's own paces: their `event_registration` and `event_verification` settings. */
    registrationEmails: string
    verifyEvery: string
  }
  regions: RegionEntry[]
  websites: WebsiteEntry[]
  pages: PageEntry[]
  /** One plain sentence per role, e.g. "translate the We Meditate website into French". */
  roles: string[]
  /** Where "Open SahajCloud" lands, when the email names access. */
  openUrl: null | string
  settingsUrl: string
  /** Who a region manager writes to for help. */
  supportEmail: string
}

/**
 * What a manager was just given, in words for someone who may open the Atlas
 * once in years: who did it, what it is, what they can do now, and what we will
 * ask of them next.
 *
 * ⚠ **Plain words are the point** (owner decision, 2026-12-04). A class's
 * manager is its "contact person" here, never a "manager" or "event manager",
 * and nothing says "responsibility", "listing" or "Sahaj Atlas" to a reader who
 * knows the map only as their country's website.
 *
 * One email per project (`summarizeGrants`). Each kind of thing it names gets a
 * heading of its own only when there is more than one kind.
 */
export function ResponsibilityEmail(props: ResponsibilityEmailProps) {
  const { name, project, settingsUrl } = props
  const brand = getEmailBrand(project)
  const sections = buildSections(props)
  const withHeadings = sections.length > 1
  const lead = sections[0]

  return (
    <EmailLayout
      brand={brand}
      // Several kinds each carry their own heading, so the card's names them all.
      heading={withHeadings ? 'What you now look after' : lead?.heading}
      previewText={lead?.preview}
      footer={
        <>
          {`You’re getting this because ${props.assigner ? `${props.assigner} added you` : 'you were added'} in SahajCloud, where ${SYSTEM_PURPOSE[project]}. `}
          <Link href={settingsUrl} style={styles.footerLink}>
            Choose which emails you get
          </Link>
          .
        </>
      }
    >
      <Text style={styles.paragraph}>
        Hello <strong>{name}</strong>,
      </Text>
      {sections.map((section) => (
        <Fragment key={section.key}>
          {withHeadings ? <SectionHeading>{section.heading}</SectionHeading> : null}
          {section.body}
        </Fragment>
      ))}
    </EmailLayout>
  )
}

/** What SahajCloud is, in the footer's one clause, per project. */
const SYSTEM_PURPOSE: Record<ProjectSlug, string> = {
  'sahaj-atlas': 'the Sahaja Yoga class map is kept up to date',
  'wemeditate-web': 'the We Meditate website is kept up to date',
  'wemeditate-app': 'the We Meditate app is kept up to date',
}

interface Section {
  key: string
  heading: string
  /** The inbox preview line: the section's opening sentence. */
  preview: string
  /** The subject, when this section leads the email. */
  subject: string
  body: ReactNode
}

/**
 * The subject: the leading section's, so the inbox line names the widest thing
 * the email gives — a region before the classes inside it. `null` when the
 * email names nothing, and then it is never sent.
 */
export function responsibilitySubject(props: ResponsibilityEmailProps): null | string {
  return buildSections(props)[0]?.subject ?? null
}

function buildSections(props: ResponsibilityEmailProps): Section[] {
  return [
    regionSection(props),
    websiteSection(props),
    classSection(props),
    pageSection(props),
    accessSection(props),
  ].filter((section): section is Section => section !== null)
}

function regionSection({
  assigner,
  project,
  regions,
  supportEmail,
}: ResponsibilityEmailProps): null | Section {
  if (regions.length === 0) return null
  const titles = regions.map((region) => region.title)
  const names = joinList(titles)
  const short = subjectNames(titles, 'regions')
  const single = regions.length === 1 ? regions[0]! : null
  const opening = assigner
    ? `${assigner} has made you the region manager for ${names}.`
    : `You're now the region manager for ${names}.`
  const where = single ? single.title : 'your regions'

  return {
    key: 'regions',
    heading: single ? `You're the region manager for ${single.title}` : 'Your regions',
    preview: opening,
    subject: assigner
      ? `${assigner} made you the region manager for ${short}`
      : `You're now the region manager for ${short}`,
    body: (
      <>
        <Text style={styles.paragraph}>{opening}</Text>
        <Text style={tight}>As region manager you:</Text>
        <ul style={bullets}>
          <li>add new classes in {where} and choose each one&apos;s contact person</li>
          <li>hear from us when a contact person stops answering our regular check</li>
          <li>review changes visitors suggest for classes in {where}</li>
        </ul>
        {regions.map((region) => (
          <DetailCard key={region.openUrl} title={region.title} details={regionDetails(region)}>
            <ActionList
              project={project}
              actions={[
                {
                  href: region.openUrl,
                  icon: 'log-in',
                  label: `Open ${region.title} in SahajCloud`,
                },
                ...(region.viewUrl
                  ? [{ href: region.viewUrl, icon: 'map-pin' as const, label: 'View on the map' }]
                  : []),
              ]}
            />
          </DetailCard>
        ))}
        <ActionList
          project={project}
          actions={[
            {
              href: mailtoHref(supportEmail, `Region manager for ${names}`),
              icon: 'mail',
              label: `Email ${supportEmail}`,
              note: 'if you need help',
            },
          ]}
        />
        <NextSteps
          steps={['About once a month you’ll get a short summary of anything waiting for you.']}
        />
      </>
    ),
  }
}

function regionDetails(region: RegionEntry): CardDetail[] {
  return [
    ...(region.classCount !== null
      ? [
          {
            label: 'Classes on the map',
            value: region.classCount === 0 ? 'None yet' : `${region.classCount} today`,
          },
        ]
      : []),
    ...(region.site ? [{ label: 'Shown on', value: region.site }] : []),
  ]
}

function websiteSection({ assigner, project, websites }: ResponsibilityEmailProps): null | Section {
  if (websites.length === 0) return null
  const named = (site: WebsiteEntry) => site.domain ?? site.title
  const siteNames = websites.map(named)
  const names = joinList(siteNames)
  const short = subjectNames(siteNames, 'websites')
  const opening = assigner
    ? `${assigner} has listed you as the person who looks after the Sahaja Yoga class map on ${names}.`
    : `You're now the person who looks after the Sahaja Yoga class map on ${names}.`

  return {
    key: 'websites',
    heading: websites.length === 1 ? `Your class map on ${names}` : 'Your websites',
    preview: opening,
    subject: assigner
      ? `${assigner} asked you to look after the class map on ${short}`
      : `You now look after the class map on ${short}`,
    body: (
      <>
        <Text style={styles.paragraph}>{opening}</Text>
        {websites.map((site) => (
          <DetailCard
            key={site.guideUrl}
            title={named(site)}
            details={[
              { label: 'Map page', value: site.mapPage ?? 'Not chosen yet' },
              {
                label: 'Map',
                value: site.installed ? (
                  <span style={found}>✓ Found on your site</span>
                ) : (
                  <span style={notFound}>
                    We can’t find it on your site yet. The install guide shows how to add it.
                  </span>
                ),
              },
            ]}
          >
            <ActionList
              project={project}
              actions={[
                { href: site.guideUrl, icon: 'wrench', label: 'Open the install guide' },
                ...(site.viewUrl
                  ? [
                      {
                        href: site.viewUrl,
                        icon: 'globe' as const,
                        label: site.mapPage ? 'View map on your site' : 'View your site',
                      },
                    ]
                  : []),
              ]}
            />
          </DetailCard>
        ))}
        <NextSteps
          steps={[
            'If the map stops loading, we’ll say so in a short summary email, about once a month.',
          ]}
        />
      </>
    ),
  }
}

function classSection({ assigner, classes, project }: ResponsibilityEmailProps): null | Section {
  if (!classes || classes.items.length === 0) return null
  const { linkColor } = getEmailBrand(project)
  const { created, items, registersOnline, registrationEmails, site, verifyEvery } = classes
  const count = items.length
  const one = count === 1
  const what = one ? 'a Sahaja Yoga class' : `${count} Sahaja Yoga classes`
  const on = site ? ` on ${site}` : ''
  const to = site ? ` to ${site}` : ' to the class map'
  const whose = one ? 'the' : 'their'
  const opening = assigner
    ? created
      ? `${assigner} has added ${what}${to} and listed you as ${whose} contact person.`
      : `${assigner} has listed you as the contact person for ${one ? 'this Sahaja Yoga class' : what}${on}.`
    : `You're now the contact person for ${one ? 'this Sahaja Yoga class' : what}${on}.`

  return {
    key: 'classes',
    heading: one ? 'Your Sahaja Yoga class' : 'Your Sahaja Yoga classes',
    preview: opening,
    subject: assigner
      ? `${assigner} listed you as the contact person for ${what}`
      : `You're now the contact person for ${what}`,
    body: (
      <>
        <Text style={styles.paragraph}>{opening} Here are the details:</Text>
        {items.map((item) => (
          <ClassCard key={item.updateUrl} item={item} linkColor={linkColor} project={project} />
        ))}
        <NextSteps
          steps={[
            ...(registersOnline > 0
              ? [
                  registrationNote({
                    count: registersOnline,
                    frequency: registrationEmails,
                    of: count,
                  }),
                ]
              : []),
            `${verificationPace(verifyEvery)} we’ll email you to check ${one ? 'the class is' : 'your classes are'} still running. One click is enough to confirm.`,
          ]}
        />
      </>
    ),
  }
}

/** The same card the regular check shows for a class; only the actions differ. */
function ClassCard({
  item,
  linkColor,
  project,
}: {
  item: ClassEntry
  linkColor: string
  project: ProjectSlug
}) {
  return (
    <DetailCard
      title={item.title}
      notice={
        <>
          {item.flagged ? (
            <Text style={warning}>
              Visitors reported they couldn&apos;t find this class, so it was taken off the map.
              Please check the details first.
            </Text>
          ) : null}
          {item.flagged || item.viewUrl ? null : (
            <Text style={warning}>{OFF_MAP[item.offMap ?? 'unknown']}</Text>
          )}
        </>
      }
      details={classDetails({ linkColor, ...item })}
    >
      <ActionList
        project={project}
        actions={[
          ...(item.viewUrl
            ? [{ href: item.viewUrl, icon: 'map-pin' as const, label: 'View on the map' }]
            : []),
          ...(item.regionManager ? [askAction(item.regionManager, item.title)] : []),
          { href: item.updateUrl, icon: 'square-pen', label: 'Update the details yourself' },
        ]}
      />
    </DetailCard>
  )
}

/** "Email Jean Dupont, manager for Lyon", addressed with the class named. */
function askAction(
  manager: { email: string; name: string; region: string },
  about: string,
): EmailAction {
  return {
    href: mailtoHref(manager.email, `About ${about}`),
    icon: 'mail',
    label: `Email ${manager.name}, manager for ${manager.region}`,
    note: 'if something isn’t right',
  }
}

function pageSection({ assigner, pages, project }: ResponsibilityEmailProps): null | Section {
  if (pages.length === 0) return null
  const single = pages.length === 1 ? pages[0]! : null
  const short = single ? `“${single.title}”` : `${pages.length} pages`
  const what = single ? `the page ${short}` : short
  const opening = assigner
    ? `${assigner} has asked you to look after ${what} on We Meditate.`
    : `You now look after ${what} on We Meditate.`

  return {
    key: 'pages',
    heading: single ? 'Your We Meditate page' : 'Your We Meditate pages',
    preview: opening,
    subject: assigner
      ? `${assigner} asked you to look after ${short} on We Meditate`
      : `You now look after ${short} on We Meditate`,
    body: (
      <>
        <Text style={styles.paragraph}>
          {opening} You edit {single ? 'its' : 'their'} text and pictures in SahajCloud.
        </Text>
        {pages.map((page) => (
          <Fragment key={page.editUrl}>
            {single ? null : <Text style={itemTitle}>{page.title}</Text>}
            <ActionList
              project={project}
              actions={[
                { href: page.editUrl, icon: 'square-pen', label: 'Edit the page' },
                ...(page.viewUrl
                  ? [{ href: page.viewUrl, icon: 'globe' as const, label: 'View the page' }]
                  : []),
              ]}
            />
          </Fragment>
        ))}
      </>
    ),
  }
}

// No full-access copy: promotion to admin sends no email (owner decision,
// 2026-12-04), and an admin's assignment names only what was assigned.
function accessSection({
  assigner,
  openUrl,
  project,
  roles,
}: ResponsibilityEmailProps): null | Section {
  if (roles.length === 0) return null
  const who = assigner ?? 'Someone'
  const opening =
    roles.length === 1
      ? `${who} has given you access to SahajCloud so you can ${roles[0]}.`
      : `${who} has given you access to SahajCloud so you can:`

  return {
    key: 'access',
    heading: 'Your access to SahajCloud',
    preview: roles.length === 1 ? opening : `${opening} ${joinList(roles)}`,
    subject: assigner
      ? `${assigner} gave you access to SahajCloud`
      : `You now have access to SahajCloud`,
    body: (
      <>
        <Text style={roles.length > 1 ? tight : styles.paragraph}>{opening}</Text>
        {roles.length > 1 ? (
          <ul style={bullets}>
            {roles.map((role) => (
              <li key={role}>{role}</li>
            ))}
          </ul>
        ) : null}
        {openUrl ? (
          <ActionList
            project={project}
            actions={[{ href: openUrl, icon: 'log-in', label: 'Open SahajCloud' }]}
          />
        ) : null}
      </>
    ),
  }
}

/**
 * "Seekers can register for the class online, and we'll email you each day
 * someone does." The pace is the reader's own setting, so what it promises is
 * what they will get.
 */
function registrationNote({
  count,
  frequency,
  of,
}: {
  count: number
  frequency: string
  of: number
}): string {
  const who =
    count < of
      ? `Seekers can register online for ${count} of these classes`
      : `Seekers can register for ${of === 1 ? 'the class' : 'these classes'} online`
  return `${who}, ${REGISTRATION_PACES[frequency] ?? REGISTRATION_PACES.Daily}`
}

const REGISTRATION_PACES: Record<string, string> = {
  Immediate: 'and we’ll email you each time someone does.',
  Daily: 'and we’ll email you a list of new sign-ups once a day.',
  Weekly: 'and we’ll email you a list of new sign-ups once a week.',
  Never: 'and you’ll find who signed up in SahajCloud. You’ve turned off the emails about it.',
}

/** "Once a month", "Every 3 months" — a re-verification period, in words. */
function verificationPace(frequency: string): string {
  if (frequency === 'Monthly') return 'Once a month'
  const months = /^(\d+) Months$/.exec(frequency)?.[1]
  return months ? `Every ${months} months` : 'Every few months'
}

/** Why seekers cannot see a class, and what puts it back. */
const OFF_MAP: Record<'draft' | 'expired' | 'unknown', string> = {
  draft: 'This class still needs to be published. It’s not yet public.',
  expired:
    'It was taken off the map because nobody confirmed it was still running. Check the details, then choose Publish to bring it back.',
  unknown: 'It isn’t on the map yet.',
}

/** "Lyon", "Lyon and Grenoble", then "3 regions" — a subject line stays short. */
function subjectNames(names: string[], plural: string): string {
  return names.length <= 2 ? joinList(names) : `${names.length} ${plural}`
}

/**
 * "a", "a and b", "a, b and c".
 *
 * ⚠ Not `Intl.ListFormat('en')`, which spells three items "a, b, and c". The
 * Oxford comma is wording, and the wording here is the owner's.
 */
function joinList(parts: string[]): string {
  return parts.length > 1
    ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`
    : (parts[0] ?? '')
}

const tight: CSSProperties = { ...styles.paragraph, margin: '0 0 4px' }
const bullets: CSSProperties = { margin: '0 0 16px', paddingLeft: '22px', fontSize: '15px' }
const itemTitle: CSSProperties = { fontSize: '16px', fontWeight: 700, margin: '0 0 6px' }
const warning: CSSProperties = { fontSize: '14px', color: '#b45309', margin: '0 0 12px' }
const found: CSSProperties = { color: '#15803d' }
const notFound: CSSProperties = { color: '#b45309' }
