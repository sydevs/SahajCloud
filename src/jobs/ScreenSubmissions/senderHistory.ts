import type { PayloadRequest } from 'payload'

import { createHash } from 'node:crypto'

import { isSpamStrike } from './verdicts'

/**
 * How far back the history checks look. Must stay comfortably inside the
 * shortest retention window that holds the rows they count against — see
 * `@/collections/UserSubmissions/retention`, where the same number is pinned
 * from the other side. A
 * shorter retention would blind these checks silently: they would pass
 * everything, with no error anywhere.
 */
export const HISTORY_WINDOW_HOURS = 24

/**
 * How many prior **machine-refused** submissions one sender may have inside the
 * window before the next is refused on sight.
 *
 * Five is chosen to be obviously past normal use. The cost of being wrong is a
 * submission flagged for triage rather than deleted, which a manager can still
 * read and unwind.
 */
export const REPEAT_SENDER_MAX = 5

/**
 * How many of a sender's recent rows are loaded to judge them. The duplicate check
 * compares bodies in memory, so the rows themselves are needed: above
 * `REPEAT_SENDER_MAX`, so the threshold stays reachable, and low enough that a sender
 * blasting thousands of submissions costs one bounded read rather than a table scan.
 */
const HISTORY_SCAN_LIMIT = 50

/** What the sender's recent history says about them. */
export interface SenderHistory {
  /** Machine-refused submissions inside the window, excluding this one. */
  spamCount: number
  /** Whether this exact text already arrived from this sender inside the window. */
  duplicate: boolean
}

/**
 * Look up what this sender has been doing lately — **across every intake**, which is
 * the whole reason for one table: a sender hitting contact, proposals and registrations
 * is one history. An anonymous submission carries no `user`, so it has none here and is
 * judged by the address checks alone.
 *
 * ⚠ **Both counts come off one bounded page**, selected by the indexed `user` and
 * `createdAt` columns. The duplicate check has to compare bodies in memory, so the page
 * is loaded anyway; a second `count` on `status` would buy only exactness above
 * `HISTORY_SCAN_LIMIT`, well past the threshold either way.
 */
export async function loadSenderHistory({
  req,
  submissionId,
  userId,
  since,
  bodyHash,
}: {
  req: PayloadRequest
  /** The row being screened. Excluded from its own history. */
  submissionId: number
  userId: number
  since: Date
  /** The body being screened, already digested. Absent skips the duplicate check. */
  bodyHash: string | null
}): Promise<SenderHistory> {
  const { docs } = await req.payload.find({
    collection: 'user-submissions',
    where: {
      user: { equals: userId },
      createdAt: { greater_than: since.toISOString() },
      id: { not_equals: submissionId },
    },
    select: { status: true, submissionData: true },
    limit: HISTORY_SCAN_LIMIT,
    depth: 0,
    pagination: false,
    overrideAccess: true,
    req,
  })

  // ⚠ **The duplicate check sees one sender only**, unlike the cross-sender check it
  // descends from, which caught one payload blasted from many addresses. shortcut: that
  // needs a queryable `bodyHash` column, which `user-submissions` has yet to carry.
  return {
    spamCount: docs.filter(isSpamStrike).length,
    duplicate:
      bodyHash != null && docs.some((doc) => hashSubmissionBody(doc.submissionData) === bodyHash),
  }
}

/**
 * A stable digest of a submission's free text, for the duplicate check.
 *
 * Keys are **sorted** before hashing: `submissionData` is an array in whatever order
 * the caller sent it, and two identical submissions must still hash alike.
 *
 * `null` where there is no free text, because hashing the empty string would make every
 * name-and-address row a duplicate of every other. `BODY_KEYS` holds the prose keys
 * only — `name`, `locale` and the context keys repeat on every submission one person
 * sends, so including them would make two unrelated ones hash alike.
 */
export function hashSubmissionBody(entries: unknown): string | null {
  if (!Array.isArray(entries)) return null

  const pairs = (entries as { field?: unknown; value?: unknown }[])
    .filter(
      (entry): entry is { field: string; value: string } =>
        typeof entry?.field === 'string' &&
        typeof entry?.value === 'string' &&
        BODY_KEYS.has(entry.field) &&
        entry.value.trim() !== '',
    )
    .map((entry) => `${entry.field}=${entry.value.trim()}`)
    .sort()

  if (pairs.length === 0) return null

  return createHash('sha256').update(pairs.join('\n')).digest('hex')
}

const BODY_KEYS: ReadonlySet<string> = new Set(['message', 'note', 'subject'])
