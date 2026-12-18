import type { RegistrationAnswer } from './questions'

import { mailtoHref } from '@/lib/utilities/mailto'

type ReplyArgs = {
  registrantName: string
  eventTitle: string
  startDate?: null | string
  answers: RegistrationAnswer[]
}

/**
 * The pre-filled reply body: a greeting, blank room for the manager to write,
 * then a quoted recap of the registration (event, start date, answers) so the
 * seeker sees the context. A `mailto:` can't set `In-Reply-To`/`References`
 * headers — the manager's own client sends the reply — so it can't thread into
 * the confirmation email; this quote stands in for the chain instead.
 */
export function buildReplyBody(args: ReplyArgs): string {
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

/**
 * A manager's reply to one registrant — from the notification email and from
 * the admin's registration drawer alike.
 *
 * ⚠ `email` goes into the `href` unencoded, so it must be an address that
 * passed Payload's `email` validator — `users.email`, which `senderEmail` reads.
 */
export function registrationReplyHref(args: ReplyArgs & { email: string }): string {
  return mailtoHref(
    args.email,
    `Re: Your registration for ${args.eventTitle}`,
    buildReplyBody(args),
  )
}
