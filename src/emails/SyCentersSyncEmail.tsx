import type { CSSProperties } from 'react'

import { Fragment } from 'react'
import { Column, Img, Link, Row, Section, Text } from 'react-email'

import { emailIconUrl, type EmailBrand, type EmailIcon, EMAIL_ICON_TONES } from '@/plugins/email'

import { BrandButtonRow, EmailLayout, styles } from './EmailLayout'

/** One centre the report names, by its SYCenters id. */
interface CentreLine {
  id: number
  name: string
  reason?: string
}

interface SyCentersSyncEmailProps {
  brand: EmailBrand
  dryRun: boolean
  added: number
  updated: number
  /** Classes the sync had removed, back because their centre is. */
  restored: number
  /** Classes removed, counted by why. */
  removed: { reason: string; count: number }[]
  /** Classes the run had no change for. */
  upToDate: number
  adopted: number
  deletedByHand: number
  /** Centres not added because their state has a manager, counted by state. */
  managedState: Record<string, number>
  /** Regions this run created (or would), by name. */
  newStates: string[]
  newCities: string[]
  failed: CentreLine[]
  noLocation: CentreLine[]
  classesUrl: string
  /** Each outcome's classes as a filtered admin list, where the run can name them. */
  listUrls?: { added?: string; updated?: string; restored?: string }
}

const classes = (count: number) => `${count} ${count === 1 ? 'class' : 'classes'}`
const centres = (count: number) => `${count} ${count === 1 ? 'centre' : 'centres'}`
const counted = (count: number, text: string) => (count ? [`${count} ${text}`] : [])
const listFormat = new Intl.ListFormat('en-GB', { style: 'long', type: 'conjunction' })
/** Enough names to recognise, not a first run's hundred. */
const NAMED_MAX = 10

/** "2 states: Goa and Sikkim", or the first ten and how many more. */
function named(names: string[], one: string, many: string): string[] {
  if (!names.length) return []
  const shown = names.slice(0, NAMED_MAX)
  const more = names.length - shown.length
  const list = more ? `${shown.join(', ')} and ${more} more` : listFormat.format(shown)
  return [`${names.length} ${names.length === 1 ? one : many}: ${list}`]
}

/**
 * One SYCenters sync's outcome, for the support inbox: one row per outcome
 * with its reasons beside it, changes first, then every centre a person has to
 * look at.
 */
export function SyCentersSyncEmail(props: SyCentersSyncEmailProps) {
  const { brand, dryRun, failed, noLocation } = props
  const label = (done: string, todo: string) => (dryRun ? todo : done)
  const removed = props.removed.reduce((sum, { count }) => sum + count, 0)
  const urls = props.listUrls ?? {}
  const linked = (text: string, href?: string): OutcomeLine => (href ? { text, href } : text)
  const regions = [
    ...named(props.newStates, 'state', 'states'),
    ...named(props.newCities, 'city', 'cities'),
  ]
  const managed = Object.entries(props.managedState).sort(
    ([a, x], [b, y]) => y - x || a.localeCompare(b),
  )
  // An outcome with nothing to count is left out, so every row shown says something.
  const outcomes = (
    [
      props.added > 0 && {
        icon: 'circle-plus',
        tone: 'success',
        label: label('Added', 'To add'),
        lines: [linked(classes(props.added), urls.added)],
      },
      props.updated > 0 && {
        icon: 'refresh-cw',
        tone: 'info',
        label: label('Updated', 'To update'),
        lines: [linked(classes(props.updated), urls.updated)],
      },
      props.restored > 0 && {
        icon: 'undo-2',
        tone: 'success',
        label: label('Back on the map', 'To bring back'),
        lines: [linked(classes(props.restored), urls.restored)],
      },
      removed > 0 && {
        icon: 'trash',
        tone: 'danger',
        label: label('Removed', 'To remove'),
        lines: props.removed.map(({ count, reason }) => `${count} ${reason}`),
      },
      regions.length > 0 && {
        icon: 'map-plus',
        tone: 'info',
        label: label('New regions', 'Regions to create'),
        lines: regions,
      },
      props.upToDate + props.adopted + props.deletedByHand > 0 && {
        icon: 'circle-check',
        tone: 'muted',
        label: 'Unchanged',
        lines: [
          ...counted(props.upToDate, 'up to date'),
          ...counted(props.adopted, 'adopted by a manager'),
          ...counted(props.deletedByHand, 'deleted by hand'),
        ],
      },
      managed.length > 0 && {
        icon: 'ban',
        tone: 'muted',
        label: 'Not added',
        lines: managed.map(([state, count]) => `${centres(count)} in ${state}`),
      },
    ] satisfies (false | Outcome)[]
  ).filter((row) => row !== false)
  const stuck = failed.length + noLocation.length
  const stuckTitle = `${centres(stuck)} ${label('could not be synced', 'would not be synced')}`

  return (
    <EmailLayout
      brand={brand}
      heading={dryRun ? 'SYCenters dry run' : 'SYCenters sync finished'}
      previewText={stuck ? stuckTitle : label('Nothing needs a look', 'Nothing was written')}
      footer={
        <>
          Synced classes stay unverified, with no manager, until someone adopts them, and a state
          with a manager gets no new ones. You’re receiving this because this address is the support
          contact for {brand.productName}.
        </>
      }
    >
      {dryRun ? (
        <Text style={styles.paragraph}>
          Nothing was written. This is what a real run would change on the map.
        </Text>
      ) : null}

      <Section style={card}>
        {outcomes.length ? (
          outcomes.map((outcome, index) => (
            <OutcomeRow
              key={outcome.label}
              {...outcome}
              last={index === outcomes.length - 1}
              linkColor={brand.linkColor}
            />
          ))
        ) : (
          <OutcomeRow
            icon="circle-check"
            tone="muted"
            label="Nothing to sync"
            lines={['No centre changed']}
            last
            linkColor={brand.linkColor}
          />
        )}
      </Section>

      {stuck ? (
        <Section style={callout}>
          <Row>
            <Column style={iconCell}>
              <Img
                src={emailIconUrl('triangle-exclamation-point', 'warning')}
                width="20"
                height="20"
                alt=""
                style={iconImage}
              />
            </Column>
            <Column style={{ verticalAlign: 'top' }}>
              <Text style={calloutTitle}>{stuckTitle}</Text>
              {dryRun ? null : <Text style={calloutNote}>The next run tries each again.</Text>}
              <CentreGroup title="No pin on SYCenters" centres={noLocation} />
              <CentreGroup title="Could not be read, placed or saved" centres={failed} />
            </Column>
          </Row>
        </Section>
      ) : null}

      <BrandButtonRow
        brand={brand}
        buttons={[{ href: props.classesUrl, label: 'View synced classes' }]}
      />
    </EmailLayout>
  )
}

/** One outcome: its icon in the outcome's colour, what happened, and each count with its reason. */
interface Outcome {
  icon: EmailIcon
  tone: keyof typeof EMAIL_ICON_TONES
  label: string
  lines: OutcomeLine[]
}

/** A count, linked to the admin list of its classes when the run can name them. */
type OutcomeLine = string | { text: string; href: string }

/** The icon is decorative: the label names the outcome. */
function OutcomeRow({
  icon,
  label,
  last,
  linkColor,
  lines: values,
  tone,
}: Outcome & { last?: boolean; linkColor: string }) {
  const cell = last ? { ...rowCell, borderBottom: 'none' } : rowCell
  return (
    <Row>
      <Column style={{ ...iconCell, ...cell }}>
        <Img src={emailIconUrl(icon, tone)} width="20" height="20" alt="" style={iconImage} />
      </Column>
      <Column style={{ ...labelCell, ...cell }}>{label}</Column>
      <Column style={{ ...valueCell, ...cell }}>
        {values.map((line, index) => (
          <Fragment key={index}>
            {index > 0 ? <br /> : null}
            {typeof line === 'string' ? (
              line
            ) : (
              <Link href={line.href} style={{ ...styles.link, color: linkColor }}>
                {line.text}
              </Link>
            )}
          </Fragment>
        ))}
      </Column>
    </Row>
  )
}

function CentreGroup({ centres: group, title }: { centres: CentreLine[]; title: string }) {
  if (!group.length) return null
  return (
    <>
      <Text style={groupTitle}>{title}</Text>
      {group.map(({ id, name, reason }) => (
        <Text key={id} style={centreLine}>
          <strong>#{id}</strong> {name}
          {reason ? (
            <>
              <br />
              <span style={centreReason}>{reason}</span>
            </>
          ) : null}
        </Text>
      ))}
    </>
  )
}

const card: CSSProperties = {
  backgroundColor: '#ffffff',
  borderRadius: '6px',
  padding: '4px 14px',
  margin: '0 0 20px',
}
const rowCell: CSSProperties = {
  padding: '9px 0',
  verticalAlign: 'top',
  borderBottom: '1px solid #eef0f2',
}
// Fixed width so every label starts on one line, whichever icon leads it.
const iconCell: CSSProperties = { width: '30px', verticalAlign: 'top' }
const iconImage: CSSProperties = { display: 'block', marginTop: '1px' }
const labelCell: CSSProperties = {
  width: '38%',
  paddingRight: '12px',
  color: '#1f2937',
  fontSize: '14px',
  fontWeight: 700,
}
const valueCell: CSSProperties = { color: '#1f2937', fontSize: '14px' }

const callout: CSSProperties = {
  backgroundColor: '#fff8e6',
  borderLeft: '4px solid #f0b429',
  borderRadius: '4px',
  padding: '12px 14px',
  margin: '0 0 20px',
}
const calloutTitle: CSSProperties = {
  color: '#1f2937',
  fontSize: '15px',
  fontWeight: 700,
  margin: '0 0 6px',
}
const calloutNote: CSSProperties = { color: '#5f6673', fontSize: '14px', margin: '-4px 0 6px' }
const groupTitle: CSSProperties = {
  color: '#5f6673',
  fontSize: '13px',
  fontWeight: 700,
  margin: '10px 0 2px',
}
const centreLine: CSSProperties = {
  color: '#1f2937',
  fontSize: '14px',
  lineHeight: 1.45,
  margin: '0 0 6px',
}
const centreReason: CSSProperties = { color: '#5f6673' }
