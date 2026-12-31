import type {
  CollectionBeforeChangeHook,
  CollectionBeforeOperationHook,
  RequestContext,
} from 'payload'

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
export const eventWriteOf = (context: RequestContext): EventWrite | undefined =>
  context[EVENT_WRITE] as EventWrite | undefined

/**
 * Drop a restored version's `deletedAt`, so the stamps below compute from the row
 * Payload will store rather than from the version's own columns.
 *
 * Payload clears that column itself, but only after the whole `beforeChange` chain has run,
 * so restoring a version captured while the class was trashed stamped `publicStatus: 'trashed'`
 * and `qualityOpenCount: 0` onto a live row (payload 3.97.0).
 *
 * ⚠ `_status` is the sibling rewrite and is NOT normalised here. A draft restore writes no
 * row at all — only a version — so the live row keeps its status, and `stampPublicStatus`
 * branches on the draft flag instead.
 */
export const clearRestoredDeletedAt: CollectionBeforeChangeHook = ({ context, data }) => {
  if (eventWriteOf(context)?.operation !== 'restoreVersion') return data
  return { ...data, deletedAt: null }
}
