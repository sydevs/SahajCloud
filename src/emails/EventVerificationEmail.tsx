import type { CSSProperties, ReactNode } from 'react'

import { Column, Img, Row, Section, Text } from 'react-email'

import { mailtoHref } from '@/lib/utilities/mailto'
import type { ProjectSlug } from '@/payload-types'
import { EMAIL_ICON_TONES, type EmailIcon, emailIconUrl, getEmailBrand } from '@/plugins/email'

import {
  ActionList,
  classDetails,
  DetailCard,
  type EmailAction,
  EmailLayout,
  ProgressBar,
  regionManagerAction,
  SectionHeading,
  styles,
  viewOnMapAction,
} from './EmailLayout'

const calloutBox: CSSProperties = {
  borderRadius: '4px',
  padding: '12px 14px',
  margin: '4px 0 16px',
  fontSize: '14px',
  color: '#1f2937',
  lineHeight: 1.5,
}
const calloutIconCell: CSSProperties = { width: '30px', verticalAlign: 'top', paddingTop: '1px' }

/** One already-passing check, as a ticked line. */
const doneItem: CSSProperties = {
  fontSize: '14px',
  color: '#4b5563',
  margin: '0 0 4px',
}

/** One open recommendation: its label in bold, what was found on the line below. */
const openItem: CSSProperties = {
  fontSize: '15px',
  color: '#1f2937',
  lineHeight: 1.5,
  margin: '0 0 12px',
}

/**
 * The completed-listing note's box. Deliberately grey rather than another
 * `CALLOUT_COLORS` entry: those are keyed on how urgent verification is, and
 * this says the opposite. It's a box at all because the complete state carries
 * neither a section heading nor a progress bar, so without one it runs
 * straight into the class card above it.
 */
const completeCallout: CSSProperties = {
  backgroundColor: '#ffffff',
  borderLeft: '4px solid #9ca3af',
  borderRadius: '4px',
  padding: '12px 14px',
  margin: '28px 0 16px',
}

/**
 * The completed-listing note's first line. Carries the emphasis a
 * `SectionHeading` would, without its uppercase treatment — inside the box it
 * reads as the note's own opening rather than as another section of the email.
 */
const completeHeading: CSSProperties = {
  fontSize: '15px',
  fontWeight: 700,
  color: '#1f2937',
  margin: '0 0 4px',
}

/** Escalation level → email copy. Mirrors the job's reminder stages. */
export type ReminderLevel = 'due' | 'escalated' | 'urgent' | 'expired'

/** Who the reminder is going to — its manager, or a region manager above it. */
export type ReminderAudience = 'manager' | 'region'

/** Key event facts shown in the email so the manager can verify at a glance. */
export interface EventDetails {
  title: string
  /** `Address` (offline) or `Online`. */
  locationLabel: string
  /** One-line address, or the online URL. */
  location: string
  /** One-line schedule summary. */
  schedule: string
  /** What seekers can reach on the listing (`seekerContactLines`), one line each. */
  contact?: string[]
  /** Formatted scheduled-break lines, when any. */
  breaks?: string[]
  /** Date the event was last verified (shown in every email). */
  lastVerified: string
  /** Registrations in the last 30 days — omitted when there are none. */
  recentRegistrations?: number
}

/** The event manager's contact card, shown to region managers. */
export interface EventManagerContact {
  name: string
  contacts: { label: string; value: string }[]
}

/**
 * The region manager the event manager's replies reach — the nearest one above
 * the event: what a `Reply-To` and a `mailto:` need, and the region the email
 * names them by.
 */
export interface RegionManagerContact {
  name: string
  email: string
  region: string
}

/**
 * One open listing-quality recommendation (#609), resolved for display.
 *
 * The wording is resolved before it reaches the template — the check registry
 * owns it, so the email and the admin panel can't drift apart. `key` rides
 * along unused by the render, but it's what makes the list localizable if
 * manager locales ever come back (#610 was dropped).
 */
export interface EventSuggestion {
  /** Stable check key, e.g. `description.missing`. */
  key: string
  /** The recommendation, in the imperative — "Add a description". */
  label: string
  /** What the check actually found, or why the item is worth doing. */
  detail: string
}

/**
 * How complete a listing is, as the reminder email presents it.
 *
 * Carries what already passes as well as what's open, because the point of
 * showing a manager `2 of 4` is that the 2 they've already done are visible
 * next to the 2 that aren't. Absent (`undefined`) means the listing was never
 * checked and the whole section is suppressed — distinct from a complete
 * listing, which arrives with an empty `open`.
 */
export interface EventListingProgress {
  /** What's still to do, in registry order. */
  open: EventSuggestion[]
  /** What already passes, worded as a state reached ("Has a description"). */
  done: { key: string; label: string }[]
  /** Checks passed, out of those with a verdict. `resolved <= total`. */
  resolved: number
  total: number
}

interface EventVerificationEmailProps {
  /** Recipient display name. */
  name: string
  /** The event's title. */
  eventTitle: string
  /**
   * "Yes, it's still running" for the class's contact person: the logged-out
   * verify page. A region manager does not verify, so theirs is not shown.
   */
  verifyUrl: string
  /** "Update the details yourself": a link that signs the reader in to the class's admin page. */
  updateUrl: string
  /** The class on the map, through the follow route — omitted when unpublished. */
  eventUrl?: string | null
  /** Escalation level — selects the copy. */
  level: ReminderLevel
  /** Whether the recipient is the event manager or a region manager. */
  audience: ReminderAudience
  /** Formatted date the event is / was unpublished. */
  deadline?: string
  /** Human duration the event has gone unverified. */
  sinceLastVerified: string
  /** Key event facts, rendered as the class card. */
  details?: EventDetails
  /**
   * How complete the listing is (#611). Omitted renders nothing at all — that
   * is the "never checked" case, not a clean bill of health.
   */
  listingProgress?: EventListingProgress
  /** The ancestor region linking a region manager to the event (region audience). */
  regionName?: string
  /** Event manager's contacts — shown to region managers so they can reach out. */
  eventManager?: EventManagerContact
  /** The region manager this email replies to (manager audience), offered as a link too. */
  regionManager?: RegionManagerContact
  /** Project to brand for. Defaults to `sahaj-atlas` (events are Atlas). */
  project?: ProjectSlug
}

/** Interpolation values available to every `body` below. */
interface CopyVars {
  /** The event title (bold). */
  title: ReactNode
  /** The event manager's name (bold) — for region copy. */
  manager: ReactNode
  /** The unpublish date (bold), or "shortly" when unknown. */
  deadline: ReactNode
  /** The region linking a region manager to the event (bold) — region copy. */
  region: ReactNode
  /** How long the event has gone unverified. */
  sinceLastVerified: string
}

/**
 * Wording for one state of the listing-progress section, keyed the same way
 * `VariantCopy` is: `COPY.listing[state]` mirrors `COPY.variants[audience][level]`,
 * so both states are guaranteed to carry the same fields.
 */
interface ListingStateCopy {
  /** Section heading. */
  heading: string
  /** The line under the heading. */
  intro: ReactNode
}

interface VariantCopy {
  /** Card heading. */
  heading: string
  /** Inbox preview snippet. */
  preview: string
  /** The main paragraph. */
  body: (vars: CopyVars) => ReactNode
  /** Coloured callout banner — the plain-English "do X by {deadline}" instruction. */
  callout: (vars: CopyVars) => ReactNode
}

/* ───────────────────────────────────────────────────────────────────────────
 * EMAIL COPY — edit everything here.
 *
 * `COPY.variants[audience][level]` holds the entire wording for one variation
 * (heading, inbox preview, button label, body paragraph, and optional callout)
 * in a single block, so a variation can be reworded without hunting through the
 * component. `{values}` in a `body` come from CopyVars above. Shared lines
 * (greeting, footer, button hint) sit at the top.
 * ─────────────────────────────────────────────────────────────────────────── */
const COPY: {
  greeting: (name: string) => ReactNode
  /** The contact person's own answer, and the region manager's email to them. */
  stillRunning: string
  update: string
  contactPerson: (name: string) => string
  footer: (audience: ReminderAudience, brandName: string) => ReactNode
  /** The listing-quality progress section (#611). */
  listing: {
    /** "2 of 4 complete" — the caption beside the progress bar. */
    caption: (resolved: number, total: number) => string
    /**
     * Small heading over the already-passing ticks. Open state only — when
     * everything passes, the one-line heading already introduces them.
     */
    doneHeading: string
    /** Something left to do. */
    open: ListingStateCopy
    /** Every check passing. Kept short — it's an acknowledgement, not a report. */
    complete: ListingStateCopy
  }
  /** The pre-filled email a region manager's "Contact manager" button opens. */
  contactManager: {
    subject: (eventTitle: string) => string
    body: (eventTitle: string, managerName: string) => string
  }
  /**
   * The contact person's own escape hatch: ask the region manager above them
   * for help, by link or by replying. The ask is a draft they finish — the
   * changes are theirs to name, not the region manager's to go and find.
   */
  askRegionManager: {
    note: string
    subject: (eventTitle: string) => string
    body: (eventTitle: string, regionManagerName: string) => string
  }
  variants: {
    manager: Record<ReminderLevel, VariantCopy>
    // Region managers are first looped in at `escalated`; there is no `due`.
    region: Partial<Record<ReminderLevel, VariantCopy>>
  }
} = {
  greeting: (name) => (
    <>
      Hello <strong>{name}</strong>,
    </>
  ),

  stillRunning: 'Yes, it’s still running',
  update: 'Update the details yourself',
  contactPerson: (name) => `Email ${name}, the contact person`,

  footer: (audience, brandName) => (
    <>
      You’re getting this because you’re{' '}
      {audience === 'region' ? 'a region manager' : 'the contact person for this class'} on{' '}
      {brandName}. The links in this email sign you in, so please don’t forward it.
    </>
  ),

  listing: {
    caption: (resolved, total) => `${resolved} of ${total} complete`,
    doneHeading: 'Already done',
    open: {
      heading: 'Make your class easier to find (optional)',
      intro: (
        <>
          None of this is needed to keep your class on the map. A fuller listing helps seekers find
          your class and know what to expect.
        </>
      ),
    },
    complete: {
      heading: 'Your class is easy to find',
      intro: <>Seekers have everything they need. Thank you for keeping it up to date.</>,
    },
  },

  contactManager: {
    subject: (eventTitle) => `Is your Sahaja Yoga class still running? ${eventTitle}`,
    body: (eventTitle, managerName) =>
      `Hello ${managerName},\n\nYour class “${eventTitle}” will be taken off the map soon unless we hear that it is still running. Could you answer the reminder email from Sahaj Atlas, or let me know if the class has stopped?\n\nThank you.`,
  },

  askRegionManager: {
    note: 'if you need help',
    subject: (eventTitle) => `Help with my Sahaja Yoga class: ${eventTitle}`,
    body: (eventTitle, regionManagerName) =>
      `Hello ${regionManagerName},\n\nI have been asked whether my class “${eventTitle}” is still running, and I need some help with it first.\n\nWhat needs to change:\n\n[describe the changes here]\n\nThank you.`,
  },

  variants: {
    manager: {
      due: {
        heading: 'Is your Sahaja Yoga class still running?',
        preview: 'A quick check that your class is still running.',
        body: ({ title }) => (
          <>
            We regularly check that each class on the map is still running, so seekers who come
            along find it. Please look over the details of {title} below.
          </>
        ),
        callout: ({ deadline }) => <>Let us know by {deadline} to keep it on the map.</>,
      },
      escalated: {
        heading: 'Is your Sahaja Yoga class still running?',
        preview: 'We haven’t heard back about your class yet.',
        body: ({ title }) => (
          <>We haven’t heard back about {title} yet. Please look over its details below.</>
        ),
        callout: ({ deadline }) => (
          <>Let us know by {deadline}, or the class will be taken off the map.</>
        ),
      },
      urgent: {
        heading: 'Last reminder: is your class still running?',
        preview: 'Last reminder before your class is taken off the map.',
        body: ({ title }) => (
          <>
            This is the last reminder about {title}. Please look over its details below and let us
            know.
          </>
        ),
        callout: ({ deadline }) => (
          <>Last reminder — let us know by {deadline}, or the class will be taken off the map.</>
        ),
      },
      expired: {
        heading: 'Your Sahaja Yoga class has been taken off the map',
        preview: 'We didn’t hear back, so your class is no longer on the map.',
        body: ({ sinceLastVerified, title }) => (
          <>
            We hadn’t heard about {title} for {sinceLastVerified}, so it has been taken off the map.
            If it is still running, let us know and it goes straight back on.
          </>
        ),
        callout: ({ deadline }) => <>Taken off the map on {deadline}.</>,
      },
    },

    region: {
      escalated: {
        heading: 'A contact person isn’t answering',
        preview: 'Please get in touch with the contact person for a class in your region.',
        body: ({ manager, region, title }) => (
          <>
            We asked {manager}, the contact person for {title} in {region}, whether the class is
            still running, and haven’t heard back. Please get in touch with them.
          </>
        ),
        callout: ({ deadline }) => (
          <>They need to answer by {deadline}, or the class will be taken off the map.</>
        ),
      },
      urgent: {
        heading: 'A class will soon be taken off the map',
        preview: 'Last notice before a class in your region is taken off the map.',
        body: ({ manager, region, title }) => (
          <>
            {manager}, the contact person for {title} in {region}, hasn’t answered our reminders.
            Please get in touch with them to check on the class.
          </>
        ),
        callout: ({ deadline }) => (
          <>
            Last notice — they need to answer by {deadline}, or the class will be taken off the map.
          </>
        ),
      },
      expired: {
        heading: 'A class has been taken off the map',
        preview: 'A class in your region is no longer on the map.',
        body: ({ manager, region, sinceLastVerified, title }) => (
          <>
            {title} in {region} was taken off the map after we heard nothing about it for{' '}
            {sinceLastVerified}. If it’s still running, please ask {manager} to let us know.
          </>
        ),
        callout: ({ deadline }) => <>Taken off the map on {deadline}.</>,
      },
    },
  },
}

// One look per level — calm at `due`, escalating to red once unpublished.
const CALLOUTS: Record<
  ReminderLevel,
  { bg: string; border: string; icon: EmailIcon; tone: keyof typeof EMAIL_ICON_TONES }
> = {
  due: { bg: '#eef5fc', border: '#2b6db5', icon: 'circle-check', tone: 'info' },
  escalated: { bg: '#fff8e6', border: '#f0b429', icon: 'alarm-clock', tone: 'warning' },
  urgent: { bg: '#fff4e5', border: '#f59e0b', icon: 'triangle-exclamation-point', tone: 'warning' },
  expired: { bg: '#fdecea', border: '#ef4444', icon: 'map-pin-off', tone: 'danger' },
}

/** Look up a variation's copy, throwing for unsupported combinations (region/due). */
function getVariant(audience: ReminderAudience, level: ReminderLevel): VariantCopy {
  const variant = COPY.variants[audience][level]
  if (!variant) {
    throw new Error(
      `EventVerificationEmail: the "${level}" reminder is not supported for ${audience} recipients`,
    )
  }
  return variant
}

/**
 * The already-passing checks, as ticked lines. Shared by both listing states.
 *
 * `label` is the check's `passedLabel` — a tick beside an imperative ("Take
 * the address out") reads as an endorsement of leaving it in.
 */
function renderDoneTicks(done: EventListingProgress['done'], color: string): ReactNode {
  return done.map((item) => (
    <Text key={item.key} style={doneItem}>
      <span style={{ color, fontWeight: 700 }}>✓</span> {item.label}
    </Text>
  ))
}

/**
 * Event verification email — the escalating nudge the ExpireEvents job sends as
 * an event ages `verified → reminded → escalated → urgent → expired`. All
 * wording lives in `COPY` above; this component only wires the chosen variation
 * to the layout, the class card and its actions. Region
 * managers (looped in from `escalated`) get region-framed copy plus the event
 * manager's contacts so they can follow up.
 */
export function EventVerificationEmail({
  name,
  eventTitle,
  verifyUrl,
  updateUrl,
  eventUrl,
  level,
  audience,
  deadline,
  sinceLastVerified,
  details,
  listingProgress,
  regionName,
  eventManager,
  regionManager,
  project = 'sahaj-atlas',
}: EventVerificationEmailProps) {
  const brand = getEmailBrand(project)
  const variant = getVariant(audience, level)
  const callout = CALLOUTS[level]
  const vars: CopyVars = {
    title: <strong>{eventTitle}</strong>,
    manager: <strong>{eventManager?.name ?? 'the contact person'}</strong>,
    deadline: deadline ? <strong>{deadline}</strong> : 'shortly',
    region: <strong>{regionName ?? 'your region'}</strong>,
    sinceLastVerified,
  }

  // Shown to the event's own manager only. A region manager is here to nudge
  // someone else into verifying — handing them a list of that volunteer's
  // shortcomings sours a conversation they can't act on themselves.
  //
  // A `total` of 0 would mean every check bowed out (see `requiresHandWrittenTitle`
  // / `dependsOn`), which leaves nothing to be a fraction of — suppress rather
  // than render "0 of 0 complete" and an empty bar.
  const progress = audience === 'manager' && listingProgress?.total ? listingProgress : null
  const hasOpen = (progress?.open.length ?? 0) > 0
  const listingCopy = hasOpen ? COPY.listing.open : COPY.listing.complete

  // Region managers don't verify (they may lack the details); theirs emails the
  // contact person instead. The contact person answers on the verify page.
  const contactEmail = eventManager?.contacts.find((entry) => entry.label === 'Email')?.value
  const ask: EmailAction | null =
    audience === 'manager' && regionManager
      ? regionManagerAction({
          body: COPY.askRegionManager.body(eventTitle, regionManager.name),
          manager: regionManager,
          note: COPY.askRegionManager.note,
          subject: COPY.askRegionManager.subject(eventTitle),
        })
      : audience === 'region' && contactEmail
        ? {
            href: mailtoHref(
              contactEmail,
              COPY.contactManager.subject(eventTitle),
              COPY.contactManager.body(eventTitle, eventManager?.name ?? 'there'),
            ),
            icon: 'mail',
            label: COPY.contactPerson(eventManager?.name ?? 'the contact person'),
          }
        : null
  // Asking someone comes before doing it yourself: the reader may not have
  // touched the Atlas in years (owner decision, 2026-12-04).
  const actions: EmailAction[] = [
    ...(audience === 'manager'
      ? [{ href: verifyUrl, icon: 'circle-check' as const, label: COPY.stillRunning }]
      : []),
    ...(ask ? [ask] : []),
    { href: updateUrl, icon: 'square-pen', label: COPY.update },
    ...(eventUrl ? [viewOnMapAction(eventUrl)] : []),
  ]
  const tick = brand.linkColor

  return (
    <EmailLayout
      brand={brand}
      heading={variant.heading}
      previewText={variant.preview}
      footer={COPY.footer(audience, brand.productName)}
    >
      <Text style={styles.paragraph}>{COPY.greeting(name)}</Text>
      <Text style={styles.paragraph}>{variant.body(vars)}</Text>

      <Section
        style={{
          ...calloutBox,
          backgroundColor: callout.bg,
          borderLeft: `4px solid ${callout.border}`,
        }}
      >
        <Row>
          <Column style={calloutIconCell}>
            <Img
              src={emailIconUrl(callout.icon, callout.tone)}
              width="20"
              height="20"
              alt=""
              style={{ display: 'block' }}
            />
          </Column>
          <Column style={{ verticalAlign: 'top' }}>{variant.callout(vars)}</Column>
        </Row>
      </Section>

      {audience === 'region' && eventManager ? (
        <DetailCard
          project={project}
          title="Contact person"
          details={[
            { label: 'Name', value: eventManager.name },
            ...eventManager.contacts.map((entry) => ({ label: entry.label, value: entry.value })),
          ]}
        />
      ) : null}

      {/* The welcome email's card for the same class; only the actions differ. */}
      {details ? (
        <DetailCard
          project={project}
          title={details.title}
          actions={actions}
          details={[
            ...classDetails({
              breaks: details.breaks,
              linkColor: brand.linkColor,
              location: details.location,
              online: details.locationLabel === 'Online',
              schedule: details.schedule,
              seekers: details.contact,
            }),
            ...(typeof details.recentRegistrations === 'number'
              ? [
                  {
                    label: 'Registrations',
                    value: `${details.recentRegistrations} registration${
                      details.recentRegistrations === 1 ? '' : 's'
                    } in the last 30 days`,
                  },
                ]
              : []),
            { label: 'Last confirmed', value: details.lastVerified },
          ]}
        />
      ) : (
        <ActionList actions={actions} project={project} />
      )}

      {progress ? (
        hasOpen ? (
          <Section>
            <SectionHeading>{listingCopy.heading}</SectionHeading>
            <ProgressBar
              resolved={progress.resolved}
              total={progress.total}
              color={brand.colors.primary}
              caption={COPY.listing.caption(progress.resolved, progress.total)}
            />
            <Text style={styles.hint}>{listingCopy.intro}</Text>
            {/* Every open item, uncapped: the registry is deliberately coarse
                and two of its four checks are mutually exclusive, so at most
                three can be open at once — never enough to read as a scolding. */}
            {progress.open.map((suggestion) => (
              <Text key={suggestion.key} style={openItem}>
                <strong>{suggestion.label}</strong>
                <br />
                {suggestion.detail}
              </Text>
            ))}
            {/* Only with ticks beneath it — a listing that passes nothing yet
                would otherwise get an "Already done" heading over thin air. */}
            {progress.done.length > 0 ? (
              <>
                <Text style={{ ...openItem, margin: '18px 0 4px', fontWeight: 700 }}>
                  {COPY.listing.doneHeading}
                </Text>
                {renderDoneTicks(progress.done, tick)}
              </>
            ) : null}
          </Section>
        ) : (
          // Complete: no bar, boxed. A full-width bar would only restate the
          // word "complete", and the ticks name every check it would have
          // counted — but without the bar or a `SectionHeading` the note needs
          // the box to read as its own thing rather than as more class details.
          <Section style={completeCallout}>
            <Text style={completeHeading}>{listingCopy.heading}</Text>
            <Text style={{ ...styles.hint, margin: '0 0 8px' }}>{listingCopy.intro}</Text>
            {renderDoneTicks(progress.done, tick)}
          </Section>
        )
      ) : null}
    </EmailLayout>
  )
}
