import type { CollectionBeforeOperationHook, RequestContext } from 'payload'

/**
 * What a collection `beforeChange` hook on events is never told, carried from the operation
 * that started the write.
 *
 * Payload hands `beforeChange` `operation: 'create' | 'update'` and nothing else about how the
 * write was asked for. Two facts the events stamps need are missing from that:
 *
 * - **the draft argument.** "Save Draft", which leaves the live class up, and "Unpublish",
 *   which takes it down, both arrive as `_status: 'draft'`.
 * - **a version restore.** `restoreVersion` runs its hooks as an `update`.
 *
 * `beforeOperation` sees both, so it notes them on `req.context` for the stamps below it.
 */
const EVENT_WRITE = 'eventWrite'

export type EventWriteArgs = {
  operation: 'create' | 'restoreVersion' | 'update'
  /** Whether the operation was asked for as a draft save. */
  draft: boolean
}

/** Note what kind of write this is, before any of it runs. */
// shortcut: one slot per request, so an events write nested between this operation's hooks would
// overwrite it. None is; key the slot by document if one ever is.
export const noteEventWriteArgs: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (operation === 'create' || operation === 'update' || operation === 'restoreVersion') {
    req.context[EVENT_WRITE] = {
      operation,
      draft: 'draft' in args && !!args.draft,
    } satisfies EventWriteArgs
  }
  return args
}

/** The write in progress, where `noteEventWriteArgs` saw one it names. */
export const eventWriteArgsOf = (context: RequestContext): EventWriteArgs | undefined =>
  context[EVENT_WRITE] as EventWriteArgs | undefined
