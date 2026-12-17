/**
 * Where the feedback page sends a reader once their answer is recorded.
 *
 * Lives beside its only consumer rather than in `lib/registrations`: the
 * token helpers there are genuinely shared (the follow-up job *signs*, this
 * page *verifies*), but this decision is the page's alone.
 */

/** A doc's public `webUrl`, when it's populated and actually has one. */
function webUrlOf(doc: unknown): string | null {
  if (!doc || typeof doc !== 'object') return null
  const url = (doc as { webUrl?: unknown }).webUrl
  return typeof url === 'string' && url.length > 0 ? url : null
}

/**
 * Where to send the reader once their answer is recorded, so a feedback email's
 * last step becomes a way back into Atlas (sydevs/SahajAtlasWeb#164). `?feedback=`
 * is the banner trigger there, and the only marker the visit came from an email.
 *
 * **A denial never lands on the event.** They have just said the class isn't
 * there, and a fifth denial has already unpublished it, leaving `webUrl` null
 * (publish-gated). Regions aren't (`requirePublished: false` in `Regions.ts`).
 *
 * Pure, on already-loaded docs: the decision is what a test pins, the read is
 * the caller's. Null when nothing resolves keeps the reader on our own card.
 */
export function feedbackDestination(args: {
  vote: 'confirmed' | 'denied'
  event: unknown
  region: unknown
}): string | null {
  const base =
    args.vote === 'confirmed'
      ? (webUrlOf(args.event) ?? webUrlOf(args.region))
      : webUrlOf(args.region)
  if (!base) return null
  return `${base}${base.includes('?') ? '&' : '?'}feedback=${args.vote}`
}
