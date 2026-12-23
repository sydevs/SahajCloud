import type { CSSProperties, ReactNode } from 'react'

import { Fragment } from 'react'
import {
  Body,
  Button,
  Column,
  Container,
  Head,
  Heading,
  Hr,
  Html,
  Img,
  Link,
  Preview,
  Row,
  Section,
  Text,
} from 'react-email'

import type { BrandColors } from '@/lib/branding'
import { contrastRatio } from '@/lib/branding/themeColors'
import type { RegistrationEmailDetails } from '@/lib/notifications/registrationDetails'
import type { EmailStrings } from '@/lib/translations/emailStrings'
import { mailtoHref } from '@/lib/utilities/mailto'
import type { EmailBrand, EmailIcon, EmailIconColour } from '@/plugins/email'
import { CARD_BACKGROUND, emailIconUrl } from '@/plugins/email'

/**
 * Non-breaking space, spelled out rather than typed literally: it is the only
 * thing holding an empty table cell open in Outlook, and a bare literal in the
 * source is invisible enough that a later edit would quietly replace it with a
 * plain space — which HTML collapses, taking the cell with it.
 */
export const NBSP = '\u00A0'

/** Diagonal brand gradient shared by the header and CTA buttons. */
const brandGradient = (colors: BrandColors): string =>
  `linear-gradient(135deg, ${colors.primary} 0%, ${colors.light} 100%)`

/**
 * The text colour the header title and a filled button take on that gradient.
 *
 * ⚠ **`primary` is passed first because it is the only stop that always
 * paints.** Both sites set it as `backgroundColor` under the gradient's
 * `backgroundImage`, and Outlook desktop drops the image — so a text colour
 * chosen by the light stop alone is chosen by a surface those readers never
 * see. `readableTextOn` lets `primary` decide wherever both colours stay
 * legible across the gradient, and falls back to the worse stop where they do
 * not. A service's colours are never changed for this — only the text on them.
 */
export const brandTextColor = (colors: BrandColors): string =>
  readableTextOn(colors.primary, colors.light)

/**
 * Black or white for text on a brand gradient, read from the stop that paints.
 *
 * ⚠ **The brand colour itself never moves.** A service's colours are what they
 * chose; only the text on them changes.
 */
function readableTextOn(painted: string, ...rest: string[]): '#000000' | '#ffffff' {
  // `painted` is the first stop and the only one guaranteed to be there: Outlook's Word
  // engine drops `background-image` and leaves the `background-color` under it, so that
  // stop is the whole surface for those readers.
  const stops = [painted, ...rest]
  const over = (text: string, colors: string[]) =>
    Math.min(...colors.map((color) => contrastRatio(text, color)))

  // WCAG AA for large text, the floor shared by both sinks: a 24px heading reads
  // at it, and a bold button label is the lower bound of what does.
  const legible = (text: string) => over(text, stops) >= 3
  // Both colours legible over every stop → `painted` decides, the one surface certain to
  // exist. Otherwise the worst stop decides, so a pale second stop takes black off a dark
  // primary that would rather have white — what a reader of the gradient needs.
  const decisive = legible('#000000') && legible('#ffffff') ? [painted] : stops

  return over('#000000', decisive) >= over('#ffffff', decisive) ? '#000000' : '#ffffff'
}

/**
 * Neutral, non-brand structural styles shared across templates. Brand colors
 * never appear here — they are resolved per-send from `EmailBrand`.
 */
export const styles = {
  paragraph: { fontSize: '16px', margin: '0 0 16px' },
  hint: { fontSize: '14px', color: '#666666', margin: '0 0 16px' },
  // `word-wrap` too: AOL, GMX and Windows Mail ignore `word-break`, and an
  // unbroken fallback URL then widens the whole email on a phone.
  link: { wordBreak: 'break-all', wordWrap: 'break-word' },
  // #5f6673, not a lighter grey: 12px small print still needs 4.5:1 on the card.
  footer: { fontSize: '12px', color: '#5f6673', margin: 0 },
  footerLink: { color: '#5f6673', textDecoration: 'underline' },
  hr: { borderColor: '#dddddd', margin: '30px 0' },
} satisfies Record<string, CSSProperties>

const labelColumn: CSSProperties = {
  width: '38%',
  padding: '8px 12px',
  verticalAlign: 'top',
  color: '#5f6673',
  fontWeight: 600,
  fontSize: '14px',
  borderBottom: '1px solid #eef0f2',
}
const valueColumn: CSSProperties = {
  padding: '8px 12px',
  verticalAlign: 'top',
  color: '#1f2937',
  fontSize: '14px',
  borderBottom: '1px solid #eef0f2',
}

// Fixed width so every label starts on one line, whichever icon leads it.
const iconColumn: CSSProperties = { width: '30px', padding: '8px 0', verticalAlign: 'top' }
const rowIcon: CSSProperties = { display: 'block', marginTop: '3px' }

/**
 * A label/value line for the fact tables the verification, registration and
 * report emails render. Built from ReactEmail's Row + Column primitives.
 *
 * An `icon` leads the label, decorative: the label is what names the row.
 * `divider: false` is for a table's last line, where the rule has nothing
 * below it to separate.
 */
export function DetailRow({
  children,
  divider = true,
  icon,
  label,
  tone,
}: {
  children: ReactNode
  divider?: boolean
  icon?: EmailIcon
  label: ReactNode
  tone?: EmailIconColour
}) {
  const edge: CSSProperties = divider ? {} : { borderBottom: 'none' }
  return (
    <Row>
      {icon ? (
        <Column style={{ ...iconColumn, ...edge }}>
          <Img
            src={emailIconUrl(icon, tone ?? 'muted')}
            width="20"
            height="20"
            alt=""
            style={rowIcon}
          />
        </Column>
      ) : null}
      <Column style={{ ...labelColumn, ...edge }}>{label}</Column>
      <Column style={{ ...valueColumn, ...edge }}>{children}</Column>
    </Row>
  )
}

/** One action in an {@link ActionList}. */
export interface EmailAction {
  href: string
  icon: EmailIcon
  label: ReactNode
  /** Plain words after the link, e.g. "if something isn't right". */
  note?: ReactNode
}

/**
 * "Email Jean Dupont, manager for Lyon" — the region manager above a class,
 * written the same way in every template that offers them.
 */
export function regionManagerAction({
  body,
  manager,
  note,
  subject,
}: {
  body?: string
  manager: { email: string; name: string; region: string }
  note?: ReactNode
  subject: string
}): EmailAction {
  return {
    href: mailtoHref(manager.email, subject, body),
    icon: 'mail',
    label: `Email ${manager.name}, manager for ${manager.region}`,
    ...(note !== undefined && { note }),
  }
}

/** The class or region on the public map. */
export function viewOnMapAction(href: string): EmailAction {
  return { href, icon: 'map-pin', label: 'View on the map' }
}

/**
 * What the reader can do, as a list of bold links each led by an icon.
 *
 * ⚠ **Links, not buttons, wherever an email offers more than one action** (owner
 * decision, 2026-12-04): a row of two or three buttons reads as a form to fill
 * in, and a reader who has not opened the Atlas in years needs to see each
 * choice in words. An email with one action keeps its `BrandButton`.
 *
 * The icon is a hosted PNG, since no email client draws `<svg>`, and it is
 * decorative: the link's own words name the action, so `alt` is empty.
 */
export function ActionList({ actions, brand }: { actions: EmailAction[]; brand: EmailBrand }) {
  if (actions.length === 0) return null
  return (
    <Section style={actionList}>
      {actions.map((action, index) => (
        <Row key={index}>
          <Column style={actionIconCell}>
            <Img
              src={emailIconUrl(action.icon, brand.iconColour)}
              width="20"
              height="20"
              alt=""
              style={actionIcon}
            />
          </Column>
          <Column style={actionLabelCell}>
            <Link href={action.href} style={{ ...actionLink, color: brand.linkColor }}>
              {action.label}
            </Link>
            {action.note ? <span style={actionNote}> {action.note}</span> : null}
          </Column>
        </Row>
      ))}
    </Section>
  )
}

const actionList: CSSProperties = { margin: '4px 0 20px' }
// Fixed width so every label starts on one line, whichever icon leads it.
const actionIconCell: CSSProperties = { width: '30px', verticalAlign: 'top', padding: '4px 0' }
const actionIcon: CSSProperties = { display: 'block', marginTop: '2px' }
const actionLabelCell: CSSProperties = { verticalAlign: 'top', padding: '4px 0' }
const actionLink: CSSProperties = { fontSize: '16px', fontWeight: 700, textDecoration: 'none' }
const actionNote: CSSProperties = { fontSize: '14px', color: '#5f6673' }

/** One row of a {@link DetailCard}'s fact table. */
export interface CardDetail {
  label: string
  value: ReactNode
}

/**
 * A white card about one thing — a class, a region, a website: its name as a
 * heading of its own, its details as the `DetailRow` fact table the signup
 * notice uses, then what the reader can do about it.
 *
 * ⚠ **The one way a class is shown in a manager email** (owner decision,
 * 2026-12-04): the welcome and the monthly check render the same card and
 * differ only in their `actions`. A region and a website use it too, so every
 * thing an email names reads the same way.
 */
export function DetailCard({
  actions,
  brand,
  details,
  notice,
  title,
}: {
  /** What the reader can do about this one thing. None renders nothing. */
  actions?: EmailAction[]
  brand: EmailBrand
  details: CardDetail[]
  /** Said before the details — a warning about the thing, when there is one. */
  notice?: ReactNode
  title: ReactNode
}) {
  return (
    <Section style={detailCard}>
      <Heading as="h3" style={detailCardTitle}>
        {title}
      </Heading>
      {notice}
      <Section style={detailCardTable}>
        {details.map((detail) => (
          <DetailRow key={detail.label} label={detail.label}>
            {detail.value}
          </DetailRow>
        ))}
      </Section>
      <ActionList actions={actions ?? []} brand={brand} />
    </Section>
  )
}

const detailCard: CSSProperties = {
  backgroundColor: '#ffffff',
  borderRadius: '6px',
  padding: '16px 18px 4px',
  margin: '0 0 20px',
}
const detailCardTitle: CSSProperties = {
  fontSize: '18px',
  fontWeight: 700,
  color: '#1f2937',
  lineHeight: 1.35,
  margin: '0 0 12px',
}
const detailCardTable: CSSProperties = { margin: '0 0 12px' }

/** Each value on its own line, for a detail row's value. */
export const lines = (values: ReactNode[]): ReactNode =>
  values.map((line, index) => (
    <Fragment key={index}>
      {index > 0 ? <br /> : null}
      {line}
    </Fragment>
  ))

/** What a class card says about a class: when, where, and who seekers can reach. */
export function classDetails({
  breaks,
  linkColor,
  location,
  online,
  schedule,
  seekers,
}: {
  /** Scheduled breaks, one line each. */
  breaks?: string[]
  /** The brand's `linkColor`, for an online class's link. */
  linkColor: string
  /** The address, or the online link. */
  location?: string
  online: boolean
  schedule?: string
  /** One line each; none leaves the row out, so nobody is nudged to fill it. */
  seekers?: string[]
}): CardDetail[] {
  const where =
    location && /^https?:\/\//.test(location) ? (
      <Link href={location} style={{ ...styles.link, color: linkColor }}>
        {location}
      </Link>
    ) : (
      location
    )
  return [
    ...(schedule ? [{ label: 'When', value: schedule }] : []),
    ...(breaks?.length ? [{ label: 'Scheduled breaks', value: lines(breaks) }] : []),
    ...(location ? [{ label: online ? 'Online' : 'Where', value: where }] : []),
    ...(seekers?.length ? [{ label: 'Seekers can reach', value: lines(seekers) }] : []),
  ]
}

/** A label-above-value itinerary line. */
function StackedDetailRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Section style={stackedRow}>
      <Text style={stackedLabel}>{label}</Text>
      <Text style={stackedValue}>{children}</Text>
    </Section>
  )
}

/**
 * The guest itinerary card both registrant emails open with — the class, when,
 * where and who — then its one call to action.
 *
 * Only the online CTA repeats its URL as plain text: a client that strips the
 * button would leave the join link unrecoverable, whereas the venue address is
 * already in the card.
 */
export function EventItinerary({
  brand,
  details,
  strings,
  when = details.scheduleLine,
}: {
  brand: EmailBrand
  details: RegistrationEmailDetails
  strings: EmailStrings
  when?: ReactNode
}) {
  const { location } = details
  const accent = brand.linkColor
  return (
    <>
      <Section style={detailBlock}>
        <Heading as="h3" style={eventTitle}>
          {details.eventTitle}
        </Heading>
        <StackedDetailRow label={strings.when_label}>{when}</StackedDetailRow>
        {location.type === 'offline' ? (
          <StackedDetailRow label={strings.where_label}>{location.address}</StackedDetailRow>
        ) : null}
        {details.contact ? (
          <StackedDetailRow label={strings.contact_label}>{details.contact}</StackedDetailRow>
        ) : null}
      </Section>

      {location.type === 'online' ? (
        <>
          <BrandButton href={location.joinUrl} brand={brand}>
            {strings.online_cta}
          </BrandButton>
          <Text style={styles.hint}>
            {strings.online_link_hint}
            <br />
            <Link href={location.joinUrl} style={{ ...styles.link, color: accent }}>
              {location.joinUrl}
            </Link>
          </Text>
        </>
      ) : null}

      {location.type === 'offline' && location.mapsUrl ? (
        <BrandButton href={location.mapsUrl} brand={brand}>
          {strings.directions_cta}
        </BrandButton>
      ) : null}
    </>
  )
}

/** "What happens next", as a bulleted list; nothing when there is no step. */
export function NextSteps({ steps }: { steps: ReactNode[] }) {
  if (steps.length === 0) return null
  return (
    <Section style={{ margin: '0 0 16px' }}>
      <Text style={nextHeading}>What happens next</Text>
      <ul style={nextList}>
        {steps.map((step, index) => (
          <li key={index} style={nextItem}>
            {step}
          </li>
        ))}
      </ul>
    </Section>
  )
}

/** Forwarded question-and-answer pairs under one heading; nothing when there are none. */
export function AnswerList({
  answers,
  heading,
}: {
  answers: { label: string; value: string }[]
  heading: string
}) {
  if (answers.length === 0) return null
  return (
    <Section>
      <SectionHeading>{heading}</SectionHeading>
      {/* Keyed by position: a form can ask the same question twice. */}
      {answers.map((answer, index) => (
        <Fragment key={index}>
          <Text style={answerQuestion}>{answer.label}</Text>
          <Text style={answerValue}>{answer.value}</Text>
        </Fragment>
      ))}
    </Section>
  )
}

type BrandButtonVariant = 'primary' | 'secondary'

/** Fill + border for a button variant: filled brand gradient, or an outlined secondary. */
function brandButtonVariantStyle(brand: EmailBrand, variant: BrandButtonVariant): CSSProperties {
  return variant === 'secondary'
    ? {
        color: brand.linkColor,
        backgroundColor: '#ffffff',
        border: `1px solid ${brand.linkColor}`,
      }
    : {
        color: brandTextColor(brand.colors),
        backgroundColor: brand.colors.primary,
        backgroundImage: brandGradient(brand.colors),
      }
}

interface BrandButtonRowProps {
  brand: EmailBrand
  /** Buttons rendered inline and centered together as a group. */
  buttons: { href: string; label: ReactNode; variant?: BrandButtonVariant }[]
}

/**
 * A row of call-to-action buttons centered together (inline-block in a centered
 * cell), rather than spread across the width. Use for 2–3 short actions.
 */
export function BrandButtonRow({ brand, buttons }: BrandButtonRowProps) {
  return (
    <Section style={buttonContainer}>
      {buttons.map((cta, index) => (
        <Button
          key={index}
          href={cta.href}
          style={{
            ...button,
            ...brandButtonVariantStyle(brand, cta.variant ?? 'primary'),
            ...buttonInRow,
          }}
        >
          {cta.label}
        </Button>
      ))}
    </Section>
  )
}

/** Call-to-action button, filled with the brand gradient. */
export function BrandButton({
  href,
  brand,
  children,
}: {
  href: string
  brand: EmailBrand
  children: ReactNode
}) {
  return <BrandButtonRow brand={brand} buttons={[{ href, label: children }]} />
}

/**
 * A horizontal progress bar with its own "N of M" caption.
 *
 * Built from `Row`/`Column` (i.e. a real `<table>`) with `backgroundColor` on
 * the cells, because that is the one fill technique every client renders —
 * Outlook's Word engine drops CSS backgrounds on a styled `<div>`, and no email
 * client can be relied on for `<progress>` or a gradient. A zero-width cell is
 * omitted rather than emitted at `width: 0%`, which some clients round up to a
 * visible sliver: an empty bar would otherwise show a stub of "complete".
 */
export function ProgressBar({
  resolved,
  total,
  color,
  caption,
}: {
  resolved: number
  total: number
  /** Fill colour — pass the brand primary so the bar reads as "ours". */
  color: string
  /** Text beside the bar, e.g. "2 of 4 complete". */
  caption: string
}) {
  const percent = total > 0 ? Math.round((resolved / total) * 100) : 0
  // Height comes from line-height: an empty table cell collapses in Outlook,
  // so each cell carries a non-breaking space sized to the bar instead.
  const cell: CSSProperties = { height: '8px', fontSize: '1px', lineHeight: '8px' }

  return (
    <Section style={{ margin: '0 0 14px' }}>
      <Row>
        {percent > 0 ? (
          <Column style={{ ...cell, width: `${percent}%`, backgroundColor: color }}>{NBSP}</Column>
        ) : null}
        {percent < 100 ? (
          <Column style={{ ...cell, width: `${100 - percent}%`, backgroundColor: '#e5e7eb' }}>
            {NBSP}
          </Column>
        ) : null}
      </Row>
      <Text style={{ fontSize: '13px', color: '#5f6673', margin: '6px 0 0', fontWeight: 600 }}>
        {caption}
      </Text>
    </Section>
  )
}

/** A heading for one part of an email (Registration answers, Make your class easier to find, …). */
export function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <Heading as="h3" style={sectionHeading}>
      {children}
    </Heading>
  )
}

interface EmailLayoutProps {
  brand: EmailBrand
  /** Card heading shown above the body content. */
  heading?: string
  /** Inbox-preview snippet (hidden in the rendered body). */
  previewText?: string
  children: ReactNode
  /** Small print under a rule, closing the card. */
  footer?: ReactNode
}

/**
 * Shared transactional-email shell: gradient brand header, card body, footer.
 *
 * Every brand token (color, product name, icon) comes from `brand`, so a new
 * email is just its body content and a project never appears hardcoded.
 */
export function EmailLayout({ brand, heading, previewText, children, footer }: EmailLayoutProps) {
  return (
    <Html>
      <Head />
      {previewText ? <Preview>{previewText}</Preview> : null}
      <Body style={main}>
        <Container style={container}>
          <Section
            style={{
              ...header,
              backgroundColor: brand.colors.primary,
              backgroundImage: brandGradient(brand.colors),
            }}
          >
            {brand.iconUrl ? (
              <Img
                src={brand.iconUrl}
                alt={brand.productName}
                width="48"
                height="48"
                style={icon}
              />
            ) : null}
            <Heading style={{ ...headerTitle, color: brandTextColor(brand.colors) }}>
              {brand.productName}
            </Heading>
          </Section>
          <Section style={card}>
            {heading ? (
              <Heading as="h2" style={cardHeading}>
                {heading}
              </Heading>
            ) : null}
            {children}
            {footer ? (
              <>
                <Hr style={styles.hr} />
                <Text style={styles.footer}>{footer}</Text>
              </>
            ) : null}
          </Section>
        </Container>
      </Body>
    </Html>
  )
}

// ⚠ Inline only, never a media query: react-email moves a Section's padding
// onto an inner `<td>` a class cannot reach in every client. The side padding is
// what a phone loses three times over, so it is kept narrow everywhere — the
// 600px container already centres itself on a wide screen.
const main: CSSProperties = {
  backgroundColor: '#ffffff',
  fontFamily: 'Arial, sans-serif',
  color: '#333333',
  lineHeight: '1.6',
  padding: '20px 0',
}

const container: CSSProperties = {
  maxWidth: '600px',
  margin: '0 auto',
}

const header: CSSProperties = {
  padding: '28px 20px',
  textAlign: 'center',
  borderRadius: '8px 8px 0 0',
}

const icon: CSSProperties = {
  display: 'block',
  margin: '0 auto 12px',
  padding: '8px',
  borderRadius: '50%',
  backgroundColor: '#ffffff',
  objectFit: 'contain',
}

const headerTitle: CSSProperties = {
  margin: 0,
  fontSize: '24px',
}

const card: CSSProperties = {
  backgroundColor: CARD_BACKGROUND,
  padding: '28px 20px',
  borderRadius: '0 0 8px 8px',
}

// ⚠ Text colour, never the brand's: the brand colour is how a reader tells a link.
const cardHeading: CSSProperties = {
  marginTop: 0,
  fontSize: '20px',
  color: '#1f2937',
}

const buttonContainer: CSSProperties = {
  textAlign: 'center',
  margin: '30px 0',
}

// A small horizontal gap between buttons sitting inline in a centered row.
const buttonInRow: CSSProperties = {
  margin: '0 6px',
}

const button: CSSProperties = {
  padding: '14px 30px',
  borderRadius: '5px',
  fontWeight: 'bold',
  textDecoration: 'none',
  display: 'inline-block',
}

// Shared so every template's section headers match. Body-coloured and in
// sentence case: a small grey uppercase label read as a caption, not as the
// start of a part of the email. The top margin separates it from what precedes.
const sectionHeading: CSSProperties = {
  margin: '28px 0 10px',
  fontSize: '17px',
  fontWeight: 700,
  color: '#1f2937',
  lineHeight: 1.35,
}

// Guest-itinerary stacked row: brand-coloured uppercase label above its value.
const stackedRow: CSSProperties = { margin: '16px 0' }
const stackedLabel: CSSProperties = {
  color: '#5f6673',
  fontSize: '12px',
  fontWeight: 'bold',
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  margin: '0 0 4px',
}
const stackedValue: CSSProperties = { fontSize: '16px', margin: 0 }

const detailBlock: CSSProperties = {
  backgroundColor: '#ffffff',
  borderRadius: '6px',
  padding: '4px 16px',
  margin: '0 0 24px',
}
// Neutral rather than the brand accent, which the links and the CTA carry.
const eventTitle: CSSProperties = { fontSize: '18px', color: '#333333', margin: '16px 0 0' }

const answerQuestion: CSSProperties = {
  fontSize: '14px',
  fontWeight: 600,
  color: '#374151',
  margin: '0 0 2px',
}
const answerValue: CSSProperties = {
  fontSize: '14px',
  color: '#1f2937',
  margin: '0 0 12px',
  whiteSpace: 'pre-wrap',
}
const nextHeading: CSSProperties = {
  color: '#374151',
  fontSize: '14px',
  fontWeight: 700,
  margin: '0 0 4px',
}
const nextList: CSSProperties = { margin: 0, paddingLeft: '22px' }
const nextItem: CSSProperties = { color: '#4b5563', fontSize: '14px', margin: '0 0 4px' }
