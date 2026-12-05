import type { CSSProperties, ReactNode } from 'react'

import { Fragment } from 'react'
import { Link, Text } from 'react-email'

import type { ProjectSlug } from '@/payload-types'
import { getEmailBrand } from '@/plugins/email'

import {
  ActionList,
  type CardDetail,
  classDetails,
  DetailCard,
  type EmailAction,
  EmailLayout,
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
          {`You're getting this because ${props.assigner ? `${props.assigner} added you` : 'you were added'} in SahajCloud, where ${SYSTEM_PURPOSE[project]}. `}
          <Link href={settingsUrl} style={{ color: '#6b7280', textDecoration: 'underline' }}>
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
 * the email gives — a region before the classes inside it.
 */
export function responsibilitySubject(props: ResponsibilityEmailProps): string {
  return buildSections(props)[0]?.subject ?? 'Your access to SahajCloud'
}

/** Whether the email names anything at all. One that does not is never sent. */
export const namesAnything = (props: ResponsibilityEmailProps): boolean =>
  buildSections(props).length > 0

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
  const brand = getEmailBrand(project)
  const names = joinList(regions.map((region) => region.title))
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
      ? `${assigner} made you the region manager for ${subjectNames(regions, 'regions')}`
      : `You're now the region manager for ${subjectNames(regions, 'regions')}`,
    body: (
      <>
        <Text style={styles.paragraph}>{opening}</Text>
        <Text style={tight}>As region manager you:</Text>
        <ul style={bullets}>
          <li>add new classes in {where} and choose each one&apos;s contact person</li>
          <li>hear from us when a contact person stops answering our monthly check</li>
          <li>review changes visitors suggest for classes in {where}</li>
        </ul>
        {regions.map((region) => (
          <DetailCard key={region.openUrl} title={region.title} details={regionDetails(region)}>
            <ActionList
              brand={brand}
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
          brand={brand}
          project={project}
          actions={[
            {
              href: `mailto:${supportEmail}?subject=${encodeURIComponent(`Region manager for ${names}`)}`,
              icon: 'mail',
              label: `Email ${supportEmail}`,
              note: 'if you need help',
            },
          ]}
        />
        <NextStep>
          About once a month you&apos;ll get a short summary of anything waiting for you.
        </NextStep>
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
  const brand = getEmailBrand(project)
  const named = (site: WebsiteEntry) => site.domain ?? site.title
  const names = joinList(websites.map(named))
  const opening = assigner
    ? `${assigner} has listed you as the person who looks after the Sahaja Yoga class map on ${names}.`
    : `You're now the person who looks after the Sahaja Yoga class map on ${names}.`

  return {
    key: 'websites',
    heading: websites.length === 1 ? `Your class map on ${names}` : 'Your websites',
    preview: opening,
    subject: assigner
      ? `${assigner} asked you to look after the class map on ${subjectNames(
          websites.map((site) => ({ title: named(site) })),
          'websites',
        )}`
      : `You now look after the class map on ${subjectNames(
          websites.map((site) => ({ title: named(site) })),
          'websites',
        )}`,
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
              brand={brand}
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
        <NextStep>
          If the map stops loading, we&apos;ll say so in a short summary email, about once a month.
        </NextStep>
      </>
    ),
  }
}

function classSection({ assigner, classes, project }: ResponsibilityEmailProps): null | Section {
  if (!classes || classes.items.length === 0) return null
  const brand = getEmailBrand(project)
  const { created, items, site } = classes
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
          <ClassCard key={item.updateUrl} brand={brand} item={item} project={project} />
        ))}
        <NextStep>
          About once a month we&apos;ll email you to check{' '}
          {one ? 'the class is' : 'your classes are'} still running. One click is enough to confirm.
        </NextStep>
      </>
    ),
  }
}

/** The same card the monthly check shows for a class; only the actions differ. */
function ClassCard({
  brand,
  item,
  project,
}: {
  brand: ReturnType<typeof getEmailBrand>
  item: ClassEntry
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
          {item.viewUrl ? null : <Text style={warning}>It isn&apos;t on the map yet.</Text>}
        </>
      }
      details={classDetails({ brand, ...item })}
    >
      <ActionList
        brand={brand}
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
  const subject = encodeURIComponent(`About ${about}`)
  return {
    href: `mailto:${manager.email}?subject=${subject}`,
    icon: 'mail',
    label: `Email ${manager.name}, manager for ${manager.region}`,
    note: 'if something isn’t right',
  }
}

function pageSection({ assigner, pages, project }: ResponsibilityEmailProps): null | Section {
  if (pages.length === 0) return null
  const brand = getEmailBrand(project)
  const single = pages.length === 1 ? pages[0]! : null
  const what = single ? `the page “${single.title}”` : `${pages.length} pages`
  const opening = assigner
    ? `${assigner} has asked you to look after ${what} on We Meditate.`
    : `You now look after ${what} on We Meditate.`

  return {
    key: 'pages',
    heading: single ? 'Your We Meditate page' : 'Your We Meditate pages',
    preview: opening,
    subject: assigner
      ? `${assigner} asked you to look after ${single ? `“${single.title}”` : `${pages.length} pages`} on We Meditate`
      : `You now look after ${single ? `“${single.title}”` : `${pages.length} pages`} on We Meditate`,
    body: (
      <>
        <Text style={styles.paragraph}>
          {opening} You edit {single ? 'its' : 'their'} text and pictures in SahajCloud.
        </Text>
        {pages.map((page) => (
          <Fragment key={page.editUrl}>
            {single ? null : <Text style={itemTitle}>{page.title}</Text>}
            <ActionList
              brand={brand}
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
  const brand = getEmailBrand(project)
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
            brand={brand}
            project={project}
            actions={[{ href: openUrl, icon: 'log-in', label: 'Open SahajCloud' }]}
          />
        ) : null}
      </>
    ),
  }
}

function NextStep({ children }: { children: ReactNode }) {
  return (
    <Text style={styles.hint}>
      <strong>What happens next:</strong> {children}
    </Text>
  )
}

/** "Lyon", "Lyon and Grenoble", then "3 regions" — a subject line stays short. */
function subjectNames(items: { title: string }[], plural: string): string {
  return items.length <= 2 ? joinList(items.map((item) => item.title)) : `${items.length} ${plural}`
}

/** "a", "a and b", "a, b and c". */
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
