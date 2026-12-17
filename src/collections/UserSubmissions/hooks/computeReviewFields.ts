import type { FieldHook, PayloadRequest } from 'payload'

import type { LocaleCode } from '@/lib/locales'
import { readEventImages, type EventImage } from '@/lib/utilities/eventImages'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { Event } from '@/payload-types'

import { mergeProposal, submissionRegionId } from '../lifecycle/mergeProposal'
import { buildProposedChanges } from '../lifecycle/proposedChanges'
import { submissionLocale } from '../submissionData'

/**
 * ⚠ **Both hooks below guard on `type`.** One table holds four intakes, and a
 * registration names an event too, so without it every single-document read of a
 * contact, subscribe or registration row pays an `events` findByID plus a diff
 * over the whole Events `flattenedFields`. `admin.condition` hides fields, not hooks.
 */

/**
 * Load the proposal's target event once per request; both hooks below need it.
 * Never forwards the caller's `req`: these hooks run in the `afterRead` of a
 * create, and joining that open transaction for a read-only projection aborted
 * the write outright, leaving an id with no row behind it. `req` keys the memo.
 */
function loadTargetEvent(
  req: PayloadRequest,
  targetId: number,
  locale: LocaleCode,
): Promise<Event | null> {
  return memoizeOnRequest(req, `submissionTargetEvent:${targetId}:${locale}`, async () => {
    return (await req.payload
      .findByID({
        collection: 'events',
        id: targetId,
        // The copy the sender corrected is the copy they read.
        locale,
        depth: 0,
        // A proposal can target a trashed or draft-only event; showing the
        // reviewer "no current value" for every field would misrepresent it.
        draft: true,
        trash: true,
        overrideAccess: true,
        disableErrors: true,
        // ⚠ `previewEvent` copies this row whole, and its readers need not
        // pass `eventContactsFieldAccess` for the event's log (#908), nor be
        // admins for the import row (#1231). An exclusion select carries every
        // column it does not name, so a lock added on `events` wants a line here.
        select: { activityLog: false, legacyData: false },
      })
      .catch(() => null)) as Event | null
  })
}

/**
 * The assigned manager, at most once per request. `data.manager` is still a bare
 * id inside a field `afterRead`, and a diff line reading `Manager: 496` names
 * nobody. Same no-`req` rule as the target event above.
 */
function loadManager(req: PayloadRequest, managerId: number): Promise<unknown> {
  return memoizeOnRequest(req, `submissionManager:${managerId}`, async () =>
    req.payload
      .findByID({
        collection: 'managers',
        id: managerId,
        depth: 0,
        // ⚠ `name` alone: the row lands verbatim in `previewEvent`, which
        // every manager reads, and `overrideAccess` skips the field locks
        // (#908, `docs/rules/access.md`).
        select: { name: true },
        overrideAccess: true,
        disableErrors: true,
      })
      .catch(() => null),
  )
}

/** The manager as something renderable, or the raw id if they've since gone. */
async function resolveManager(req: PayloadRequest, value: unknown): Promise<unknown> {
  const managerId = relationId(value)
  if (managerId == null) return null
  return (await loadManager(req, managerId)) ?? managerId
}

/**
 * The merged event's photographs, at most once per request. Resolved after the
 * merge rather than by raising `loadTargetEvent`'s depth: that load is shared
 * with `computeProposedChanges`, where a populated relationship would render by
 * name and change the reviewer's diff. Same no-`req` rule as the loads above.
 */
function loadImages(req: PayloadRequest, imageIds: number[]): Promise<EventImage[]> {
  return memoizeOnRequest(req, `submissionImages:${imageIds.join(',')}`, () =>
    readEventImages(imageIds, { payload: req.payload, overrideAccess: true }).catch(() => []),
  )
}

/**
 * `previewEvent` — the merged event, for the live-preview iframe. Live preview
 * posts form state into the widget's iframe, so this field *is* the transport;
 * the widget cannot read the collection back, being create-only for API clients.
 * It may rely on:
 *
 * - **`images`** — image documents with `url` and `alt`, in the event's order,
 *   and only on an **update** proposal, `images` being privileged. A missing row
 *   drops out: the widget parses per entry, and a bare id would cost it the array.
 * - **`region`** — on a new-event proposal, the id Accept will write.
 */
export const computePreviewEvent: FieldHook = async ({ data, findMany, req }) => {
  if (findMany) return null
  if (data?.type !== 'proposal') return null

  const proposed = data?.proposed as Record<string, unknown> | null | undefined
  const targetId = relationId(data?.event)
  if (targetId == null) {
    const merged = mergeProposal({ proposed, manager: await resolveManager(req, data?.manager) })
    // Accept attaches the listing to this region, and a preview that promised
    // a different one would be the disagreement `mergeProposal` exists to
    // prevent.
    const regionId = submissionRegionId({ region: data?.region })
    return regionId == null ? merged : { ...merged, region: regionId }
  }

  const merged = mergeProposal({
    proposed,
    target: await loadTargetEvent(req, targetId, submissionLocale(data?.submissionData)),
  })
  const imageIds = (Array.isArray(merged.images) ? merged.images : [])
    .map(relationId)
    .filter((id): id is number => id != null)
  return imageIds.length === 0 ? merged : { ...merged, images: await loadImages(req, imageIds) }
}

/**
 * `proposedChanges` — the field-by-field diff the reviewer reads, so a merge
 * shows as what would change rather than as a wall of values.
 *
 * Virtual, like `previewEvent`: both project `proposed` over a target event a
 * manager can edit underneath the submission, so a stored copy would go stale.
 * Both answer null on a list read too — 25 rows would mean 25 event lookups for
 * values no list column renders (the `findMany` guard, as in
 * `computeEventQualityReport`).
 */
export const computeProposedChanges: FieldHook = async ({ data, findMany, req }) => {
  if (findMany) return null
  if (data?.type !== 'proposal') return null

  const proposed = data?.proposed as Record<string, unknown> | null | undefined
  const targetId = relationId(data?.event)
  const target =
    targetId == null
      ? null
      : await loadTargetEvent(req, targetId, submissionLocale(data?.submissionData))

  // With no target, `before` is the new-event baseline, so every proposed field
  // reads as an addition — which is exactly what creating a listing is.
  const before = (target ?? mergeProposal({ proposed: null })) as Record<string, unknown>
  // The manager rides on the submission, not the patch, so assigning one shows
  // up here as what it is: the event gains a manager and is created verified.
  // Virtual, so it refreshes on read rather than as the reviewer picks — the
  // same trade every field on this page makes (`docs/rules/admin-config.md`).
  const after = mergeProposal({
    proposed,
    target,
    manager: await resolveManager(req, data?.manager),
  })

  return buildProposedChanges({
    before,
    after,
    fields: req.payload.collections?.events?.config?.flattenedFields,
  })
}
