import type {
  CollectionBeforeChangeHook,
  CollectionBeforeOperationHook,
  RequestContext,
} from 'payload'

import { publicStatusOf } from '../lifecycle/publicStatus'

/** What this write is. Set by every write to an event. */
const EVENT_WRITE = 'eventWrite'

type EventWrite = {
  operation: 'create' | 'restoreVersion' | 'update'
  /** Whether the operation was asked for as a draft save. */
  draft: boolean
}

/**
 * Note what kind of write this is, before any of it runs.
 *
 * ⚠ Only the operation's `draft` argument tells "Save Draft", which leaves the live class up,
 * from "Unpublish", which takes it down: a `beforeChange` hook sees `_status: 'draft'` for both.
 */
// shortcut: one slot per request, so an events write nested between this operation's hooks would
// overwrite it. None is; key the slot by document if one ever is.
export const noteEventWrite: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (operation === 'create' || operation === 'update' || operation === 'restoreVersion') {
    req.context[EVENT_WRITE] = {
      operation,
      draft: 'draft' in args && !!args.draft,
    } satisfies EventWrite
  }
  return args
}

/** The write in progress, where `noteEventWrite` saw one it names. */
const eventWriteOf = (context: RequestContext): EventWrite | undefined =>
  context[EVENT_WRITE] as EventWrite | undefined

/**
 * Drop a restored version's `deletedAt`, so the stamps below compute from the row Payload
 * will store. Payload clears that column itself, but only once the whole `beforeChange`
 * chain has run (payload 3.97.0).
 *
 * ⚠ Keyed on this module's own slot, not Payload's `req.context.isRestoringVersion`, which
 * is untyped and never cleared — so a later write on the same request would clear the column
 * as if it too were a restore.
 *
 * ⚠ `_status` is the sibling rewrite and is NOT normalised here: a draft restore writes no
 * row, only a version, so the live row keeps its status.
 */
export const clearRestoredDeletedAt: CollectionBeforeChangeHook = ({ context, data }) => {
  if (eventWriteOf(context)?.operation !== 'restoreVersion') return data
  return { ...data, deletedAt: null }
}

/**
 * Stamp `publicStatus` from where this save leaves the class. ⚠ Runs after
 * `syncVerificationOnSave`, which settles the stage and may publish.
 *
 * A draft saved over a public class stays `public`: the admin's lists read the newest version,
 * and visitors still see the live row. `originalDoc` is that newest version, so its stamp says
 * whether the class was public.
 */
export const stampPublicStatus: CollectionBeforeChangeHook = ({ data, originalDoc, context }) => {
  const merged = { ...originalDoc, ...data }
  const write = eventWriteOf(context)
  // Payload publishes a draft save that names `published`, except when restoring a version.
  const staysDraft =
    !!write?.draft && (write.operation === 'restoreVersion' || merged._status !== 'published')
  if (!staysDraft) return { ...data, publicStatus: publicStatusOf(merged) }

  // A stage that takes the class down (denied, expired) outranks the stamp.
  const publicStatus = publicStatusOf({ ...merged, _status: 'draft' })
  const stillPublic = publicStatus === 'draft' && originalDoc?.publicStatus === 'public'
  return { ...data, publicStatus: stillPublic ? 'public' : publicStatus }
}
