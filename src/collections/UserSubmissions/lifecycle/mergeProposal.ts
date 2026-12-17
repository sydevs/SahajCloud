import { hasContactRoute } from '@/lib/events/contactRoute'
import { relationId } from '@/lib/utilities/relationId'
import type { Event } from '@/payload-types'

/**
 * What a submission would make the event look like — one merge behind the diff
 * the reviewer reads (`ProposedChangesField`), the preview they see
 * (`previewEvent`) and the write Accept performs (`applyReview`). A diff that
 * disagreed with what Accept writes would be worse than no diff at all.
 */

/** An Events data patch: keys are Events field names, validated on the way in. */
export type ProposedPatch = Record<string, unknown>

/**
 * Everything `applyReview` adds when it creates an event from a submission —
 * so the preview and the diff can't be optimistic about fields the submitter
 * never supplied.
 *
 * A **function** of the patch, not a constant, because two defaults derive from
 * it: no proposed schedule creates a *dormant* listing, and a proposed contact
 * switches contact details on. As a constant the dormancy was invisible, and
 * reviewers accepted a complete-looking diff for an event that never appears.
 */
export function newEventDefaults(
  proposed: ProposedPatch | null | undefined,
  /**
   * The manager the reviewer assigned, if any — see the stage note below.
   * An id or a populated doc, whichever the caller holds: the write path has
   * the id, and a read at depth ≥ 1 already has the document, which is what
   * lets the diff name the manager instead of printing their row number.
   */
  manager?: unknown,
): ProposedPatch {
  const managerId = relationId(manager)
  const patch = proposed ?? {}
  return {
    languages: ['en'],
    eventType: 'offline',
    // A manager means the listing is adopted the moment it is created, which
    // is the same thing that happens when one is assigned to an unverified
    // event in the admin — so it is created verified. Without one it goes on
    // the map as unverified until somebody takes it on.
    verificationStage: managerId != null ? 'verified' : 'unverified',
    manager: managerId == null ? null : manager,
    inactive: patch.schedule == null,
    allowContact: hasContactRoute(patch),
    _status: 'published',
  }
}

/**
 * The region a new listing is created in: the proposal's own `region`, which
 * intake sets to the matched city or venue and a reviewer may correct.
 *
 * ⚠ **No fallback when a reviewer clears it.** `routingRegion` may be a state
 * or a country, and an event must sit in a city or venue, so a cleared Region
 * refuses the Accept on that field (the accept move in `machine.ts`).
 *
 * Deliberately outside {@link newEventDefaults}: in the merge it would add a
 * Region line to every new-event diff, so `previewEvent` mirrors it instead.
 */
export function submissionRegionId(submission: { region?: unknown }): number | null {
  return relationId(submission.region)
}

/**
 * Where to look for a reviewer: the region a reviewer set or intake matched,
 * else `routingRegion` — the deepest layer intake matched, which above a city
 * the atlas does not have yet is a state or a country.
 *
 * ⚠ **Never an Accept target.** An event must sit in a city or venue, so the
 * listing's own region is {@link submissionRegionId}'s narrower answer; the two
 * disagree exactly when the atlas holds no city for the address.
 *
 * `region` is read first because a reviewer can correct it, and a correction
 * must move who reviews it. `routingRegion` is written once, at intake.
 */
export function submissionRoutingRegionId(submission: {
  region?: unknown
  routingRegion?: unknown
}): number | null {
  return submissionRegionId(submission) ?? relationId(submission.routingRegion) ?? null
}

/**
 * Merge a proposal onto its target. `target` is the existing event for an
 * update proposal, or omitted for a new-event submission (which starts from
 * {@link NEW_EVENT_DEFAULTS}).
 */
export function mergeProposal(args: {
  proposed: ProposedPatch | null | undefined
  target?: Partial<Event> | null
  /** New-event submissions only — an update proposal inherits its target's. */
  manager?: unknown
}): ProposedPatch {
  const proposed = args.proposed ?? {}
  if (args.target) return mergeInto(args.target, updatePatch(proposed))
  return mergeInto(newEventDefaults(proposed, args.manager), proposed)
}

/**
 * What Accept writes over an update proposal's target: the patch, with the
 * contact box switched on when it proposes a contact — the fields behind an
 * unticked box are hidden, and a dormant class is refused without it.
 */
export function updatePatch(proposed: ProposedPatch): ProposedPatch {
  return hasContactRoute(proposed) ? { ...proposed, allowContact: true } : proposed
}

/**
 * A group value — merged into. Arrays and nulls are values, and replace.
 *
 * Lexical rich text is excluded: a plain object (`{ root: … }`) but a *value*.
 * Merging one would graft the target's root attributes onto the proposal's tree
 * — the same reason `proposedChanges` keeps it off the block path.
 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && !('root' in value)
}

/**
 * Recursive through groups, as Payload's own `update` is (verified against the
 * running API): `{ address: { venueName } }` leaves street and city as they
 * were. Replacing a group wholesale once told the reviewer that accepting a
 * venue-name correction would erase the address. An explicit `null` clears.
 */
function mergeInto(base: ProposedPatch, patch: ProposedPatch): ProposedPatch {
  const merged: ProposedPatch = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    const existing = merged[key]
    merged[key] =
      isPlainObject(existing) && isPlainObject(value) ? mergeInto(existing, value) : value
  }
  return merged
}
