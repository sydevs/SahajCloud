import type { CollectionBeforeChangeHook, CollectionBeforeOperationHook } from 'payload'

import { publicStatusOf } from '../lifecycle/publicStatus'

/** The operation, when it was asked to save a draft. Set by every write to an event. */
const DRAFT_SAVE = 'eventDraftSave'

/**
 * Note whether this write was asked for as a draft save.
 *
 * ⚠ Only the operation's `draft` argument tells "Save Draft", which leaves the live class up,
 * from "Unpublish", which takes it down: a `beforeChange` hook sees `_status: 'draft'` for both.
 */
// shortcut: one slot per request, so an events write nested between this operation's hooks would
// overwrite it. None is; key the slot by document if one ever is.
export const noteDraftSave: CollectionBeforeOperationHook = ({ args, operation, req }) => {
  if (operation === 'create' || operation === 'update' || operation === 'restoreVersion') {
    req.context[DRAFT_SAVE] = 'draft' in args && args.draft ? operation : undefined
  }
  return args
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
  const draftSave = context[DRAFT_SAVE]
  // Payload publishes a draft save that names `published`, except when restoring a version.
  const staysDraft =
    draftSave === 'restoreVersion' || (!!draftSave && merged._status !== 'published')
  if (!staysDraft) return { ...data, publicStatus: publicStatusOf(merged) }

  // A stage that takes the class down (denied, expired) outranks the stamp.
  const publicStatus = publicStatusOf({ ...merged, _status: 'draft' })
  const stillPublic = publicStatus === 'draft' && originalDoc?.publicStatus === 'public'
  return { ...data, publicStatus: stillPublic ? 'public' : publicStatus }
}
