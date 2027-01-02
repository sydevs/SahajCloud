import type { Payload, PayloadRequest, RequestContext, TypeWithVersion, Where } from 'payload'

import { commitTransaction, createLocalReq, initTransaction, killTransaction } from 'payload'

import { updateIfUnchanged } from '@/lib/atomicWrites/updateIfUnchanged'
import type { LocalizedText } from '@/lib/locales'
import type { Event } from '@/payload-types'

/**
 * The ceiling on what a bookkeeping write may touch — the union across every
 * writer. It is not any one caller's allowance: each narrows `data` to
 * the fields it owns, so a write skipping validation cannot reach a field its
 * caller has no business touching.
 */
export type EventBookkeeping = Partial<
  Pick<
    Event,
    | '_status'
    | 'confidenceScore'
    | 'nextCheckAt'
    | 'registrationsFull'
    | 'systemMeta'
    | 'verificationStage'
  >
> & {
  /**
   * The address's street and town in every locale, as `LocalizeEventAddress`
   * names them: derived from what the save already validated, never typed here.
   * Only with `locale: 'all'`, which takes each as a locale-keyed object.
   */
  address?: {
    street?: LocalizedText
    city?: LocalizedText
  }
}

/** A raw version row: localized values are locale-keyed, as `db` stores them. */
type VersionRow = TypeWithVersion<Record<string, unknown>>

/**
 * Write derived bookkeeping onto an event without publishing it or re-validating the document.
 *
 * Payload's `beforeValidate` walk fills every absent field from the stored document, so
 * `beforeChange` validates the merged whole: an event whose *stored* data fails a validator
 * added after the row was written could never be advanced, finished or logged (#835), and a
 * visitor's registration or feedback vote was rolled back by a manager's data problem (#842).
 * A write carrying editor-supplied content must validate, so it must not come through here —
 * verifying an event is one (#842).
 *
 * ⚠ **Every write takes the `where` form, which reads the main row.** The `id` form bases the
 * write on the `latest: true` version instead, so a class with a pending draft was published
 * with the manager's unsaved text and then unpublished (#1390). `unpublishAllLocales` is what
 * scopes validation to the submitted fields, and it also makes `saveVersion` overwrite that
 * pending draft in place (#841) — so the draft is snapshotted before the write and put back
 * after it, carrying the values the write landed.
 */
export async function updateEventWithoutPublishing(args: {
  payload: Payload
  id: number
  data: EventBookkeeping
  req?: PayloadRequest
  context?: RequestContext
  /**
   * The values the caller read, where something could have changed them since — the guard on
   * a write that follows slow work ({@link updateIfUnchanged}). The return says whether the
   * write landed; without an `expect` only a missing or trashed class answers `false`.
   */
  expect?: Where
  /** `all` writes a localized field as a locale-keyed object (`address`). */
  locale?: 'all'
}): Promise<boolean> {
  const { payload, id, data, context, expect, locale } = args

  // The snapshot, the write and the restore are one transaction, or a throw
  // between them leaves the draft overwritten. `LocalizeEventAddress` passes no
  // `req`, and a transaction needs one to hang on.
  const req = args.req ?? (await createLocalReq({}, payload))
  const owned = await initTransaction(req)

  try {
    const pending = await latestVersion(payload, id, req)

    const landed = await updateIfUnchanged({
      payload,
      collection: 'events',
      id,
      // Unconditional, as the id form was: `updateIfUnchanged` ANDs this with
      // the row's own id, so the two clauses agree and the write still lands.
      expect: expect ?? { id: { equals: id } },
      // `address` arrives locale-keyed under `locale: 'all'`, which Payload's
      // per-locale `Event` type cannot spell.
      data: data as Record<string, unknown>,
      locale,
      // Spread `req.context` here rather than at each call site: Payload merges it in itself,
      // so this is belt-and-braces, but a caller passing its own `context` then cannot look
      // like it is replacing the flags its request carries (the trusted-req skip).
      context: { ...req.context, ...context, skipVerifyHook: true },
      overrideAccess: true,
      // ⚠ Under this flag Payload validates only the top-level fields a write submits
      // (`collections/operations/utilities/update.js`, since 3.90) and skips the stored rest;
      // `draft: true` would write a version and no main row, leaving the event due forever.
      // Safe only while Events omits `versions.drafts.localizeStatus` (see `Events.ts`).
      unpublishAllLocales: true,
      // No caller wants the updated doc, and the default depth is 2 — so the
      // post-write afterRead would populate `region`, `manager`, `submitter` and
      // up to seven `images` per write, then discard them. Two callers run
      // inside a visitor's transaction.
      depth: 0,
      req,
    })

    if (landed && pending?.version._status === 'draft') {
      await restorePendingDraft({ payload, id, req, pending, sent: Object.keys(data) })
    }

    if (owned) await commitTransaction(req)
    return landed
  } catch (error) {
    // Only what this call opened. Payload kills an inherited transaction itself
    // when its own operation throws, and a throw from the snapshot or the
    // restore reaches the caller's operation, which kills it there.
    if (owned) await killTransaction(req)
    throw error
  }
}

/**
 * The row Payload's unpublish overwrites in place, selected the way it selects
 * it (`versions/updateLatestVersion.js`) — so the snapshot is that same row.
 */
async function latestVersion(
  payload: Payload,
  id: number,
  req: PayloadRequest,
): Promise<VersionRow | undefined> {
  const { docs } = await payload.db.findVersions<Record<string, unknown>>({
    collection: 'events',
    where: { parent: { equals: id } },
    sort: '-updatedAt',
    limit: 1,
    pagination: false,
    req,
  })
  return docs[0]
}

/**
 * Put the manager's pending draft back, carrying the bookkeeping the write landed.
 *
 * The overlay is taken from the written row rather than from `data`, because a hook may change
 * what was sent — `syncEventFullness` clears `registrationsFull` on a class with no limit.
 */
async function restorePendingDraft(args: {
  payload: Payload
  id: number
  req: PayloadRequest
  pending: VersionRow
  /** The keys the caller sent. `_status` is never one: the draft stays a draft. */
  sent: string[]
}): Promise<void> {
  const { payload, id, req, pending, sent } = args

  const after = await latestVersion(payload, id, req)
  // The write overwrites the row snapshotted above (`updateLatestVersion.js`).
  // Another row means it appended one instead, leaving the draft where it was —
  // which is how this goes quiet rather than wrong when Payload's v5 `update`
  // lands and the restore is retired.
  if (after?.id !== pending.id) return

  const written = after.version
  const draft = pending.version
  const overlay: Record<string, unknown> = {}

  for (const key of sent) {
    if (key === '_status') continue
    if (key === 'address') {
      const into = draft.address as Record<string, unknown> | null | undefined
      const from = written.address as Record<string, unknown> | null | undefined
      // A different `mapboxId` means the manager has moved the class while the
      // geocode was in flight, and those names belong to the old place.
      if (into && from && into.mapboxId === from.mapboxId) {
        overlay.address = { ...into, street: from.street, city: from.city }
      }
      continue
    }
    overlay[key] = written[key]
  }

  // A draft over a live row reports the live row's visibility, which is what the
  // write may have moved (`src/collections/Events/AGENTS.md`).
  overlay.publicStatus = written.publicStatus

  await payload.db.updateVersion({
    collection: 'events',
    id: pending.id,
    req,
    versionData: {
      createdAt: new Date(pending.createdAt).toISOString(),
      latest: true,
      parent: id,
      updatedAt: new Date(pending.updatedAt).toISOString(),
      version: { ...draft, ...overlay },
    },
  })
}
