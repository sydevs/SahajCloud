import type { Event } from '@/payload-types'

/** Whether people can see a class and, where they cannot, why not. */
export type PublicStatus = NonNullable<Event['publicStatus']>

type PublicStatusInput = Partial<Pick<Event, '_status' | 'deletedAt' | 'verificationStage'>>

/**
 * ⚠ A finished class is not `public` although its page still opens from an old link (#603):
 * the map and the feeds have dropped it.
 */
export function publicStatusOf(event: PublicStatusInput): PublicStatus {
  if (event.deletedAt) return 'trashed'
  if (event.verificationStage === 'finished') return 'finished'
  if (event._status === 'published') return 'public'
  if (event.verificationStage === 'denied' || event.verificationStage === 'expired') {
    return event.verificationStage
  }
  return 'draft'
}
