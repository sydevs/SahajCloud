import type { CSSProperties } from 'react'

import { Fragment } from 'react'
import { Column, Link, Row, Section, Text } from 'react-email'

import type { ActionPrompt } from '@/lib/atlasOverview/status'
import type { ProjectSlug } from '@/payload-types'
import { getEmailBrand } from '@/plugins/email'

import { BrandButton, EmailLayout, NBSP, NextSteps, SectionHeading, styles } from './EmailLayout'

/** One block of tiles, with the heading it sits under. */
export interface DigestTileBlock {
  heading: string
  tiles: { change?: null | string; label: string; of?: null | string; value: string }[]
}

/** Payload's own pill colours, so an email and the home it mirrors read alike. */
const PILL_COLORS = {
  error: { background: '#f7d0cc', text: '#692725' },
  'light-gray': { background: '#ebebeb', text: '#2f2f2f' },
  success: { background: '#bce1f8', text: '#12425a' },
  warning: { background: '#f3d4ba', text: '#5a3713' },
} as const

export type StatusPillStyle = keyof typeof PILL_COLORS

/** One open item: title, schedule and next step on the left; pills and their line on the right. */
export interface ItemTableRow {
  /** The next step as a sentence, its link to the page that takes it. */
  action?: null | (ActionPrompt & { href: string })
  /** Pills, most urgent first. */
  statuses: { pillStyle: StatusPillStyle; text: string }[]
  /**
   * The most urgent status's lines, one fact each, under the pills — the dashboard's own, less any
   * `action` says.
   */
  lines?: string[]
  /** When an event meets, as the dashboard shows under its title. */
  subtitle?: string
  title: string
}

/**
 * One event's new registrants.
 *
 * ⚠ **No other manager's address appears here.** These rows are registrants. A
 * colleague's contact details are theirs to share, and a digest quoting them
 * would copy personal data into every inbox up the chain (#908, #1047).
 */
export interface DigestRegistrationGroup {
  /** The event's Registrations tab (#1069). */
  allUrl: string
  /** Every active registration the event has ever had, the new ones included. */
  allTime: number
  /** The class's title. */
  title: string
  rows: {
    answers?: { label: string; value: string }[]
    attending?: null | string
    email: string
    name: string
  }[]
}

export interface DigestEmailProps {
  /** The dashboard this role's "Open your dashboard" button opens. */
  dashboardUrl: string
  /** The account page's notifications tab. */
  notificationsUrl: string
  /** Formatted, e.g. "Thursday, 5 November 2026". */
  date: string
  /** What the email is, in the reader's own terms: "Your events". */
  heading: string
  /** One line naming each section that is here, in order. */
  summary: string
  /** Statistics, when that pace is due. */
  statistics?: DigestTileBlock[]
  /** Open items, when any are due. */
  openItems?: { rows: ItemTableRow[] }
  /** An admin's closing lines: sign-ups filed as spam, deliveries that failed. */
  closingNotes?: null | { href: string; text: string }[]
  /** New registrations, grouped by event (the program role only). */
  registrations?: DigestRegistrationGroup[]
  recipientName?: null | string
  /** Project to brand for. Defaults to `sahaj-atlas` — these are Atlas roles. */
  project?: ProjectSlug
  /** Why this reader gets this email, finishing "You’re getting this because…". */
  reason: string
}

/**
 * Flat grey tiles in table cells: a flex row collapses in Outlook's Word engine
 * and an inline-block row wraps unpredictably at phone width. The gap is a
 * spacer cell, because Outlook drops a margin on a `<td>`.
 */
function StatTiles({ tiles }: { tiles: DigestTileBlock['tiles'] }) {
  if (tiles.length === 0) return null
  return (
    <Section style={{ margin: '0 0 8px' }}>
      <Row>
        {tiles.map((tile, index) => (
          <Fragment key={tile.label}>
            {index > 0 ? <Column style={tileGap}>{NBSP}</Column> : null}
            <Column style={tileCell}>
              <Text style={tileLabel}>{tile.label}</Text>
              <Text style={tileValue}>
                {tile.value}
                {tile.of ? <span style={tileOf}> of {tile.of}</span> : null}
              </Text>
              {tile.change ? <Text style={tileChange}>{tile.change}</Text> : null}
            </Column>
          </Fragment>
        ))}
      </Row>
    </Section>
  )
}

/**
 * The open-items list in two cells, so the pills and their lines run down the
 * right edge to scan: what the item is and what to do on the left, where it
 * stands on the right. A column per fact is unreadable at phone width, and an
 * email has no media query it can rely on.
 */
function ItemTable({ accent, rows }: { accent: string; rows: ItemTableRow[] }) {
  if (rows.length === 0) return null
  return (
    <Section style={{ margin: '0 0 8px' }}>
      {rows.map((row, index) => (
        <Row key={index} style={itemRow}>
          <Column style={itemMain}>
            <Text style={itemTitle}>{row.title}</Text>
            {row.subtitle ? <Text style={itemSubtitle}>{row.subtitle}</Text> : null}
            {row.action ? (
              <Text style={itemAction}>
                {row.action.lead ? (
                  <>
                    {row.action.lead.text}
                    <Link href={row.action.lead.href} style={{ color: accent }}>
                      {row.action.lead.link}
                    </Link>
                  </>
                ) : null}
                {row.action.before}
                <Link href={row.action.href} style={{ color: accent }}>
                  {row.action.link}
                </Link>
                {row.action.after}
              </Text>
            ) : null}
          </Column>
          <Column style={itemSide}>
            <Text style={itemPills}>
              {row.statuses.map((status) => (
                <Fragment key={status.text}>
                  <span
                    style={{
                      ...pill,
                      backgroundColor: PILL_COLORS[status.pillStyle].background,
                      color: PILL_COLORS[status.pillStyle].text,
                    }}
                  >
                    {status.text}
                  </span>{' '}
                </Fragment>
              ))}
            </Text>
            {row.lines?.map((line) => (
              <Text key={line} style={itemLine}>
                {line}
              </Text>
            ))}
          </Column>
        </Row>
      ))}
    </Section>
  )
}

/**
 * One event's new registrants, each in a white card like a class's: name, a
 * reply link and the date they come on one line, then every answer indented
 * under a bar in the brand colour (owner decision, 2026-12-05). A rule above
 * every class but the first keeps one class's people from running into the
 * next's.
 *
 * ⚠ The white is a table cell's background, which Outlook's Word engine draws;
 * it drops one on a `<div>`.
 */
function RegistrationCards({
  accent,
  first,
  group: { allTime, allUrl, rows, title },
}: {
  accent: string
  first: boolean
  group: DigestRegistrationGroup
}) {
  return (
    <Section style={first ? registrationGroup : { ...registrationGroup, ...laterGroup }}>
      <Text style={registrationHeading}>
        {title} <span style={newCount}>({rows.length} new)</span>
      </Text>
      {rows.map((row, index) => (
        <table
          cellPadding={0}
          cellSpacing={0}
          key={`${row.email}-${index}`}
          role="presentation"
          style={cardTable}
          width="100%"
        >
          <tbody>
            <tr>
              <td style={cardCell}>
                <Text style={personLine}>
                  <strong style={personName}>{row.name}</strong>
                  {row.email ? (
                    <>
                      {' · '}
                      <Link href={`mailto:${row.email}`} style={{ ...styles.link, color: accent }}>
                        {row.email}
                      </Link>
                    </>
                  ) : null}
                  {row.attending ? <span style={personMeta}> · coming {row.attending}</span> : null}
                </Text>
                {row.answers?.map((answer, answerIndex) => (
                  <Section
                    key={answerIndex}
                    style={{ ...answerBlock, borderLeft: `3px solid ${accent}` }}
                  >
                    <Text style={answerQuestion}>{answer.label}</Text>
                    <Text style={answerText}>{answer.value}</Text>
                  </Section>
                ))}
              </td>
            </tr>
          </tbody>
        </table>
      ))}
      <Text style={styles.hint}>
        <Link href={allUrl} style={{ color: accent }}>
          See the full registration list ({allTime})
        </Link>
      </Text>
    </Section>
  )
}

/**
 * One manager's digest for one role: what is open, how it is going, and who
 * signed up.
 *
 * ⚠ **One email per role, and the role is the subject line.** A manager who
 * runs a class, looks after a region and administers the map does three
 * different jobs, and a single email mixing them would make every section
 * somebody else's problem. `ROLES` in `buildDigest` names the role; this
 * template takes the words rather than the role.
 *
 * ⚠ **It is email only, and English only.** Every string is an admin-facing
 * label, not visitor copy — `resolveEmailStrings` serves the registrant
 * templates (`docs/rules/email.md`). A section that failed to build is left
 * out, never rendered empty, which is what stops one broken query emptying the
 * email.
 */
export function DigestEmail({
  closingNotes,
  dashboardUrl,
  date,
  heading,
  notificationsUrl,
  openItems,
  project = 'sahaj-atlas',
  reason,
  recipientName,
  registrations,
  statistics,
  summary,
}: DigestEmailProps) {
  const brand = getEmailBrand(project)
  const accent = brand.linkColor

  return (
    <EmailLayout
      brand={brand}
      heading={heading}
      previewText={summary}
      footer={
        <>
          You’re getting this because {reason}.{' '}
          <Link href={notificationsUrl} style={{ color: accent }}>
            Manage notifications
          </Link>
          .
        </>
      }
    >
      <Text style={styles.hint}>{date}</Text>
      <Text style={styles.paragraph}>
        Hello {recipientName ? <strong>{recipientName}</strong> : 'there'}, here’s what’s new:{' '}
        {summary}.
      </Text>

      {statistics?.map((block) => (
        <div key={block.heading}>
          <SectionHeading>{block.heading}</SectionHeading>
          <StatTiles tiles={block.tiles} />
        </div>
      ))}

      {openItems ? (
        <>
          <SectionHeading>Need your attention</SectionHeading>
          <ItemTable accent={accent} rows={openItems.rows} />
          {(closingNotes ?? []).map((note) => (
            <Text key={note.href} style={styles.hint}>
              {note.text}{' '}
              <Link href={note.href} style={{ color: accent }}>
                View
              </Link>
            </Text>
          ))}
        </>
      ) : null}

      {registrations?.length ? (
        <>
          <SectionHeading>New registrations</SectionHeading>
          {registrations.map((group, index) => (
            <RegistrationCards
              accent={accent}
              first={index === 0}
              group={group}
              key={`${group.title}-${group.allUrl}`}
            />
          ))}
          <NextSteps steps={REGISTRATION_NEXT_STEPS} />
        </>
      ) : null}

      <BrandButton brand={brand} href={dashboardUrl}>
        Open your dashboard
      </BrandButton>
    </EmailLayout>
  )
}

const REGISTRATION_NEXT_STEPS = [
  'If anyone asked a question, reply to them at the email address shown.',
  'Everyone who registered gets a reminder email about a day before the class.',
]

const tileCell: CSSProperties = {
  backgroundColor: '#ffffff',
  padding: '12px 14px',
  verticalAlign: 'top',
}
const tileGap: CSSProperties = { fontSize: '1px', lineHeight: '1px', width: '6px' }
const tileLabel: CSSProperties = {
  color: '#5f6673',
  fontSize: '11px',
  fontWeight: 600,
  letterSpacing: '0.04em',
  margin: '0 0 4px',
  textTransform: 'uppercase',
}
const tileValue: CSSProperties = { color: '#111827', fontSize: '22px', fontWeight: 700, margin: 0 }
const tileOf: CSSProperties = { color: '#5f6673', fontSize: '13px', fontWeight: 400 }
const tileChange: CSSProperties = { color: '#5f6673', fontSize: '12px', margin: '4px 0 0' }

const itemRow: CSSProperties = { borderBottom: '1px solid #e5e7eb' }
const itemMain: CSSProperties = { padding: '10px 12px 10px 0', verticalAlign: 'top' }
// ⚠ A fixed share, so every item's pills start at the same edge.
const itemSide: CSSProperties = {
  padding: '10px 0',
  textAlign: 'right',
  verticalAlign: 'top',
  width: '38%',
}
const itemTitle: CSSProperties = { fontSize: '15px', fontWeight: 600, margin: 0 }
const itemSubtitle: CSSProperties = { color: '#5f6673', fontSize: '13px', margin: '2px 0 0' }
const itemPills: CSSProperties = { fontSize: '12px', lineHeight: '22px', margin: 0 }
const pill: CSSProperties = {
  borderRadius: '3px',
  display: 'inline-block',
  fontSize: '12px',
  fontWeight: 600,
  padding: '2px 8px',
  whiteSpace: 'nowrap',
}
const itemLine: CSSProperties = {
  color: '#5f6673',
  fontSize: '12px',
  lineHeight: '18px',
  margin: '2px 0 0',
}
const itemAction: CSSProperties = { color: '#1f2937', fontSize: '14px', margin: '6px 0 0' }
const registrationGroup: CSSProperties = { margin: '0 0 8px' }
const laterGroup: CSSProperties = { borderTop: '1px solid #c9ced6', paddingTop: '18px' }
const registrationHeading: CSSProperties = {
  color: '#111827',
  fontSize: '17px',
  fontWeight: 700,
  margin: '0 0 10px',
}
const newCount: CSSProperties = { color: '#5f6673', fontSize: '14px', fontWeight: 400 }
const cardTable: CSSProperties = { borderCollapse: 'separate', margin: '0 0 10px' }
const cardCell: CSSProperties = {
  backgroundColor: '#ffffff',
  borderRadius: '6px',
  padding: '12px 14px 4px',
}
const personLine: CSSProperties = { color: '#1f2937', fontSize: '14px', margin: '0 0 10px' }
const personName: CSSProperties = { color: '#111827', fontSize: '15px' }
const personMeta: CSSProperties = { color: '#5f6673' }
const answerBlock: CSSProperties = { margin: '0 0 10px', paddingLeft: '10px' }
const answerQuestion: CSSProperties = {
  color: '#374151',
  fontSize: '13px',
  fontWeight: 600,
  margin: '0 0 2px',
}
const answerText: CSSProperties = {
  color: '#1f2937',
  fontSize: '14px',
  margin: 0,
  whiteSpace: 'pre-wrap',
}
