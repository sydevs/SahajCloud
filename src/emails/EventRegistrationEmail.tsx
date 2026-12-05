import { Link, Section, Text } from 'react-email'

import type { RegistrationAnswer } from '@/lib/registrations/questions'
import { mailtoHref } from '@/lib/utilities/mailto'
import type { ProjectSlug } from '@/payload-types'
import { getEmailBrand } from '@/plugins/email'

import {
  AnswerList,
  ActionList,
  DetailRow,
  EmailLayout,
  NextSteps,
  SectionHeading,
  styles,
} from './EmailLayout'

/**
 * The pre-filled reply body: a greeting, blank room for the manager to write,
 * then a quoted recap of the registration (event, start date, answers) so the
 * seeker sees the context. A `mailto:` can't set `In-Reply-To`/`References`
 * headers — the manager's own client sends the reply — so it can't thread into
 * the confirmation email; this quote stands in for the chain instead.
 */
export function buildReplyBody(args: {
  registrantName: string
  eventTitle: string
  startDate?: string | null
  answers: RegistrationAnswer[]
}): string {
  const { registrantName, eventTitle, startDate, answers } = args

  // One block per topic: the event facts, then one per Q&A. Blocks are joined by
  // a blank line and every line is `> `-quoted, so the recap reads as a clean,
  // spaced quote in the reply.
  const facts = [
    `Your registration for ${eventTitle}`,
    startDate ? `Start date: ${startDate}` : null,
  ].filter((line): line is string => line !== null)

  const blocks = [facts.join('\n'), ...answers.map((answer) => `${answer.label}\n${answer.value}`)]

  const quoted = blocks
    .join('\n\n')
    .split('\n')
    .map((line) => (line ? `> ${line}` : '>'))
    .join('\n')

  return `Hello ${registrantName},\n\n\n${quoted}\n`
}

interface EventRegistrationEmailProps {
  /** Recipient display name (the manager); omitted, the greeting is neutral. */
  recipientName?: string | null
  /** The event's title. */
  eventTitle: string
  /** Registrant's name. */
  registrantName: string
  /** Registrant's email — the Reply CTA + a mailto row both point at it. */
  registrantEmail: string
  /** Formatted start date of the session the registrant chose, when one was supplied. */
  startDate?: string | null
  /** The registrant's answers to the event's registration questions. */
  answers?: RegistrationAnswer[]
  /** A link that signs the manager in to the event's Registrations view. */
  signupsUrl: string
  /** The registrant changed a registration they already held, rather than making one. */
  isUpdate?: boolean
  /** Project to brand for. Defaults to `sahaj-atlas` (events are Atlas). */
  project?: ProjectSlug
}

/**
 * Manager-facing notification that a seeker registered for an event, or
 * updated the registration they already held.
 *
 * Informational, not an alert — no callout or deadline. Reuses the shared
 * EmailLayout shell, DetailRow fact table, and a Reply / See-all-signups link list,
 * branded for the Sahaj Atlas project (this is an internal manager notice, not
 * registrant mail, so it is not client-branded). The primary action replies to
 * the registrant (pre-filled with a quoted recap); their answers to the event's
 * registration questions are forwarded below.
 *
 * `isUpdate` changes the wording only: a manager acting on an update needs the
 * same facts and the same two links, so this is one template, not two.
 */
export function EventRegistrationEmail({
  recipientName,
  eventTitle,
  registrantName,
  registrantEmail,
  startDate,
  answers = [],
  signupsUrl,
  isUpdate = false,
  project = 'sahaj-atlas',
}: EventRegistrationEmailProps) {
  const brand = getEmailBrand(project)

  // Pre-fill a reply to the registrant (with a quoted recap) so the manager can
  // welcome them in one click.
  const replyHref = mailtoHref(
    registrantEmail,
    `Re: Your registration for ${eventTitle}`,
    buildReplyBody({ registrantName, eventTitle, startDate, answers }),
  )

  return (
    <EmailLayout
      brand={brand}
      heading={isUpdate ? 'Updated signup' : 'New signup'}
      previewText={
        isUpdate
          ? `${registrantName} updated their signup for ${eventTitle}`
          : `${registrantName} signed up for ${eventTitle}`
      }
      footer={
        <>
          You’re getting this because you’re the contact person for this class on{' '}
          {brand.productName}.
        </>
      }
    >
      <Text style={styles.paragraph}>
        Hello {recipientName ? <strong>{recipientName}</strong> : 'there'},
      </Text>
      <Text style={styles.paragraph}>
        <strong>{registrantName}</strong>
        {isUpdate ? ' has updated their signup for ' : ' has signed up for '}
        <strong>{eventTitle}</strong>.
      </Text>

      <Section>
        <SectionHeading>Signup</SectionHeading>
        <DetailRow label="Class">{eventTitle}</DetailRow>
        <DetailRow label="Name">{registrantName}</DetailRow>
        <DetailRow label="Email">
          <Link
            href={`mailto:${registrantEmail}`}
            style={{ ...styles.link, color: brand.linkColor }}
          >
            {registrantEmail}
          </Link>
        </DetailRow>
        {startDate ? <DetailRow label="Coming on">{startDate}</DetailRow> : null}
      </Section>

      <AnswerList answers={answers} heading="Their answers" />

      <ActionList
        project={project}
        actions={[
          { href: replyHref, icon: 'reply', label: `Reply to ${registrantName}` },
          { href: signupsUrl, icon: 'users', label: 'See all signups' },
        ]}
      />

      <NextSteps
        steps={[
          `If ${registrantName} asked a question, reply to this email. Your reply goes straight to them.`,
          `${registrantName} gets a reminder email about a day before the class.`,
        ]}
      />
    </EmailLayout>
  )
}
