import type { CollectionBeforeChangeHook } from 'payload'

import { eventWriteOf } from './noteEventWrite'
import { publicStatusOf } from '../lifecycle/publicStatus'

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
  const draftSave = write?.draft ? write.operation : undefined
  // Payload publishes a draft save that names `published`, except when restoring a version.
  const staysDraft =
    draftSave === 'restoreVersion' || (!!draftSave && merged._status !== 'published')
  if (!staysDraft) return { ...data, publicStatus: publicStatusOf(merged) }

  // A stage that takes the class down (denied, expired) outranks the stamp.
  const publicStatus = publicStatusOf({ ...merged, _status: 'draft' })
  const stillPublic = publicStatus === 'draft' && originalDoc?.publicStatus === 'public'
  return { ...data, publicStatus: stillPublic ? 'public' : publicStatus }
}
