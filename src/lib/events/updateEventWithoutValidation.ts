import type { Payload, PayloadRequest, RequestContext, Where } from 'payload'

import { updateIfUnchanged } from '@/lib/atomicWrites/updateIfUnchanged'
import type { LocalizedText } from '@/lib/locales'
import type { Event } from '@/payload-types'

/**
 * The ceiling on what a bookkeeping write may touch — the union across all
 * three writers. It is not any one caller's allowance: each narrows `data` to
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

/**
 * Write derived bookkeeping onto an event without re-validating the document.
 *
 * Payload's `beforeValidate` walk fills every absent field from the stored document, so
 * `beforeChange` validates the merged whole: an event whose *stored* data fails a validator
 * added after the row was written could never be advanced, finished or logged (#835), and a
 * visitor's registration or feedback vote was rolled back by a manager's data problem (#842).
 *
 * A write carrying editor-supplied content must validate, so it must not come through here —
 * verifying an event is one (#842). `saveVersion({ unpublish })` overwrites the `latest: true`
 * version rather than appending one, so a write lands on a manager's unsaved draft (#841).
 */
export async function updateEventBookkeeping(args: {
  payload: Payload
  id: number
  data: EventBookkeeping
  req?: PayloadRequest
  context?: RequestContext
  /**
   * The values the caller read, where something could have changed them since — the guard on
   * a write that follows slow work ({@link updateIfUnchanged}). The return says whether the
   * write landed; without an `expect` it is unconditional and the answer always `true`.
   */
  expect?: Where
  /** `all` writes a localized field as a locale-keyed object (`address`). */
  locale?: 'all'
}): Promise<boolean> {
  const { payload, id, data, req, context, expect, locale } = args

  const options = {
    collection: 'events' as const,
    // `address` arrives locale-keyed under `locale: 'all'`, which Payload's
    // per-locale `Event` type cannot spell.
    data: data as Record<string, unknown>,
    locale,
    // Spread `req.context` here rather than at each call site: Payload merges it in itself,
    // so this is belt-and-braces, but a caller passing its own `context` then cannot look
    // like it is replacing the flags its request carries (the trusted-req skip).
    context: { ...req?.context, ...context, skipVerifyHook: true },
    overrideAccess: true,
    // ⚠ Under this flag Payload validates only the top-level fields a write submits
    // (`collections/operations/utilities/update.js`, since 3.90) and skips the stored rest;
    // `draft: true` would write a version and no main row, leaving the event due forever.
    // Safe only while Events omits `versions.drafts.localizeStatus` (see `Events.ts`).
    unpublishAllLocales: true,
    // No caller wants the updated doc, and the default depth is 2 — so the
    // post-write afterRead would populate `region`, `manager`, `submitter` and
    // up to seven `images` per write, then discard them. Two of the three
    // callers run inside a visitor's transaction.
    depth: 0,
    req,
  }

  if (expect) return updateIfUnchanged({ payload, id, expect, ...options })

  // `as never`: Payload types `locale` without `all`, which its update takes.
  await payload.update({ ...options, id } as never)
  return true
}
