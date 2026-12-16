import type { PayloadRequest } from 'payload'

import { readSubmissionValue } from '@/collections/UserSubmissions/submissionData'
import type { UserMessageContext } from '@/emails/UserMessageEmail'

/** What a message came through, for its subject and details. */
interface MessageSource {
  name: string
  /** The details row's label: which of the two it is, where that is known. */
  label: string
}

const UNKNOWN_SOURCE: MessageSource = {
  name: 'Unknown website or app',
  label: 'Website / App',
}

/**
 * The website or app a message came through.
 *
 * Read here rather than populated at `depth: 1` so the submission read stays a
 * single narrow query — and so a deleted client degrades to a label instead of
 * throwing in a job nobody is watching.
 */
export async function messageSource(
  req: PayloadRequest,
  clientId: number | null,
): Promise<MessageSource> {
  if (clientId == null) return UNKNOWN_SOURCE

  const client = await req.payload.findByID({
    collection: 'clients',
    id: clientId,
    depth: 0,
    select: { label: true, type: true },
    overrideAccess: true,
    disableErrors: true,
    req,
  })

  if (!client?.label?.trim()) return UNKNOWN_SOURCE
  return { name: client.label, label: client.type === 'app' ? 'App' : 'Website' }
}

/**
 * Rebuild the `context` block the contact email renders, from the flat pairs it
 * now arrives as.
 *
 * The collection this replaced carried these five as a typed JSON column;
 * `user-submissions`
 * flattens them into `submissionData`, because they are the same on every type
 * and none of them is queried. This is the one place that reverses the
 * flattening, so the email template keeps its existing shape rather than
 * learning about pairs.
 *
 * ⚠ **Every value here is submitter-chosen text, and four of the five are
 * exempt from the URL scan** (`URL_EXEMPT_KEYS` — an issue report names the
 * page it happened on, and a host URL *is* a URL). The template must therefore
 * never turn them into anchors. That constraint is stated at the exemption and
 * repeated here because this is where the values meet a renderer.
 */
export function contextFromSubmissionData(entries: unknown): UserMessageContext | undefined {
  const context = {
    locale: readSubmissionValue(entries, 'locale'),
    path: readSubmissionValue(entries, 'path'),
    hostUrl: readSubmissionValue(entries, 'hostUrl'),
    userAgent: readSubmissionValue(entries, 'userAgent'),
    error: readSubmissionValue(entries, 'error'),
  }

  const present = Object.entries(context).filter(([, value]) => value != null && value !== '')
  // `undefined` rather than an object of five undefineds: the template renders a
  // details block per present key, and an empty one would print a bare heading.
  return present.length > 0 ? (Object.fromEntries(present) as UserMessageContext) : undefined
}
