import type { VerificationStage } from '@/lib/eventVerification/stages'

/**
 * Whether people can see a class and, where they cannot, why not.
 *
 * ⚠ **The order is the sort order**: Postgres sorts an enum by its declaration.
 */
export const PUBLIC_STATUSES = [
  'public',
  'draft',
  'expired',
  'denied',
  'finished',
  'trashed',
] as const

export type PublicStatus = (typeof PUBLIC_STATUSES)[number]

export interface PublicStatusInput {
  _status?: string | null
  deletedAt?: string | null
  verificationStage?: VerificationStage | null
}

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
