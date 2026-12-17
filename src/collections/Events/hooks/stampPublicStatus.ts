import type { CollectionBeforeChangeHook, CollectionBeforeOperationHook } from 'payload'

import { publicStatusOf, type PublicStatusInput } from '../lifecycle/publicStatus'

/** The operation, when it was asked to save a draft. Set by every write to an event. */
const DRAFT_SAVE = 'eventDraftSave'

/**
 * Note whether this write was asked for as a draft save.
 *
 * ⚠ Only the operation's `draft` argument tells "Save Draft", which leaves the live class up,
 * from "Unpublish", which takes it down: a `beforeChange` hook sees `_status: 'draft'` for both.
 */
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
 * and visitors still see the live row.
 */
export const stampPublicStatus: CollectionBeforeChangeHook = async ({
  data,
  originalDoc,
  context,
  req,
}) => {
  const merged: PublicStatusInput = { ...originalDoc, ...data }
  const publicStatus = publicStatusOf(merged)

  const draftSave = context[DRAFT_SAVE]
  // Payload publishes a draft save that names `published`, except when restoring a version.
  const staysDraft =
    draftSave === 'restoreVersion' || (!!draftSave && merged._status !== 'published')
  if (!staysDraft || publicStatus === 'trashed' || originalDoc?.id == null) {
    return { ...data, publicStatus }
  }

  const live = await req.payload.db.findOne<PublicStatusInput & { id: number }>({
    collection: 'events',
    where: { id: { equals: originalDoc.id } },
    select: { _status: true, deletedAt: true, verificationStage: true },
    req,
  })
  return {
    ...data,
    publicStatus:
      live && publicStatusOf(live) === 'public'
        ? 'public'
        : publicStatusOf({ ...merged, _status: 'draft' }),
  }
}
