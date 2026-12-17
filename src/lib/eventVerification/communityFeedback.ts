import type { JSONSchema4 } from 'json-schema'

/**
 * The `communityFeedback` namespace inside an Event's `systemMeta` JSON —
 * registrant confirm/deny vote tallies for an unverified listing. Written by
 * the `user-submissions` vote-sync hook (`UserSubmissions/hooks/eventFeedback.ts`),
 * alongside the indexed `confidenceScore` column (`Events.ts` carries why it is
 * real); read by the admin verification notice.
 *
 * A JSON Schema, not a hand-written reader: Payload generates the type from it
 * and validates on write, so a malformed tally cannot reach the column at all.
 * `systemMetaField` generalizes this.
 */
export const communityFeedbackJsonSchema: JSONSchema4 = {
  type: 'object',
  additionalProperties: false,
  properties: {
    confirmations: {
      type: 'number',
      description: 'Registrants who confirmed the event exists.',
    },
    denials: { type: 'number', description: 'Registrants who denied it.' },
    updatedAt: { type: 'string', description: 'ISO timestamp of the last vote applied.' },
  },
}

export interface CommunityFeedback {
  /** Registrants who confirmed the event exists. */
  confirmations: number
  /** Registrants who denied it. */
  denials: number
  /** ISO timestamp of the last vote applied. */
  updatedAt: string
}

/** Denials required before the community verdict can unpublish a listing. */
export const DENIAL_MINIMUM = 5

/**
 * Wilson upper bound below which a listing counts as community-rejected: even
 * the most optimistic read of the votes says under half the registrants
 * confirm it exists.
 */
export const WILSON_UPPER_BOUND_THRESHOLD = 0.5

export interface CommunityVerdict {
  /** Wilson lower bound (the ranking score), null until the first vote. */
  score: number | null
  /** Wilson upper bound, null until the first vote. */
  upperBound: number | null
  /** Whether the denial threshold is met (≥5 denials AND upper bound < 0.5). */
  denied: boolean
}

/**
 * The community verdict for a vote tally — pure, so the thresholds are
 * unit-testable without Payload. Uses the Wilson score interval (95%): the
 * lower bound ranks listings conservatively (few votes ⇒ low confidence), the
 * upper bound drives the unpublish rule.
 */
export function computeCommunityVerdict(args: {
  confirmations: number
  denials: number
}): CommunityVerdict {
  const { confirmations, denials } = args
  const total = confirmations + denials
  if (total <= 0) return { score: null, upperBound: null, denied: false }
  const { left, right } = wilsonInterval(confirmations, total)
  return {
    score: left,
    upperBound: right,
    denied: denials >= DENIAL_MINIMUM && right < WILSON_UPPER_BOUND_THRESHOLD,
  }
}

/** 1 − α/2 percentile of the standard normal for α = 5%. */
const Z = 1.96

/**
 * The Wilson score interval for `up` successes in `total` trials, at 95%
 * confidence. https://en.wikipedia.org/wiki/Binomial_proportion_confidence_interval#Wilson_score_interval
 *
 * Inlined, not `wilson-score-interval`: six lines of the same arithmetic with no
 * types, so using it obliged a hand-written ambient declaration free to disagree.
 */
function wilsonInterval(up: number, total: number): { left: number; right: number } {
  if (total === 0) return { left: 0, right: 0 }
  const phat = up / total
  const a = phat + (Z * Z) / (2 * total)
  const b = Z * Math.sqrt((phat * (1 - phat) + (Z * Z) / (4 * total)) / total)
  const c = 1 + (Z * Z) / total
  return { left: (a - b) / c, right: (a + b) / c }
}

/**
 * Safely read `communityFeedback` off a raw `systemMeta` value (a JSON field —
 * anything at runtime). Returns null when absent or malformed.
 */
export function readCommunityFeedback(systemMeta: unknown): CommunityFeedback | null {
  if (!systemMeta || typeof systemMeta !== 'object') return null
  const feedback = (systemMeta as { communityFeedback?: unknown }).communityFeedback
  if (!feedback || typeof feedback !== 'object') return null
  const { confirmations, denials, updatedAt } = feedback as Record<string, unknown>
  if (typeof confirmations !== 'number' || typeof denials !== 'number') return null
  return {
    confirmations,
    denials,
    updatedAt: typeof updatedAt === 'string' ? updatedAt : '',
  }
}

/**
 * Whether an event is still collecting community feedback.
 *
 * One predicate, because four surfaces ask it: the vote hook refusing a late
 * vote, the feedback page explaining why it will not take one, the follow-up
 * mail deciding whether to ask at all, and the import results table marking a
 * listing nobody has vouched for yet. Spelled at each, they were four chances
 * to disagree about when voting closes.
 *
 * `unverified` is the only stage a vote means anything on, and an unpublished
 * listing is one nobody can attend.
 */
export function isFeedbackOpen(
  event: { _status?: string | null; verificationStage?: string | null } | null | undefined,
): boolean {
  return event?.verificationStage === 'unverified' && event._status === 'published'
}
