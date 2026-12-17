/**
 * Select-option arrays for the Events collection enums.
 *
 * Values mirror the legacy Atlas source enums the #605 migration imported:
 * Rails STI / integer enums / Ruby bitmasks are remapped to these strings by
 * the Phase 3 importer.
 */

import type { PublicStatus } from './lifecycle/publicStatus'

import type { PillStyle } from '@/fields/pillCell'
import type { VerificationStage } from '@/lib/eventVerification/stages'

export const EVENT_TYPE_OPTIONS = [
  { label: 'Offline', value: 'offline' },
  { label: 'Online', value: 'online' },
] as const

/** What each verification stage is called in the admin. */
export const VERIFICATION_STAGE_LABELS: Record<VerificationStage, string> = {
  unverified: 'Unverified',
  denied: 'Denied',
  verified: 'Verified',
  reminded: 'Reminded',
  escalated: 'Escalated',
  urgent: 'Urgent',
  expired: 'Expired',
  finished: 'Finished',
}

/** Amber while the class is still up and needs someone, red once it is down or about to be. */
export const VERIFICATION_STAGE_PILLS: Record<VerificationStage, PillStyle> = {
  unverified: 'warning',
  denied: 'error',
  verified: 'success',
  reminded: 'warning',
  escalated: 'warning',
  urgent: 'error',
  expired: 'error',
  finished: 'light-gray',
}

/** Whether people can see a class, and where they cannot, why not. */
export const PUBLIC_STATUS_LABELS: Record<PublicStatus, string> = {
  public: 'Public',
  draft: 'Draft',
  expired: 'Expired',
  denied: 'Denied',
  finished: 'Finished',
  trashed: 'Trashed',
}

export const PUBLIC_STATUS_PILLS: Record<PublicStatus, PillStyle> = {
  public: 'success',
  draft: 'light-gray',
  expired: 'error',
  denied: 'error',
  finished: 'light-gray',
  trashed: 'light-gray',
}

/**
 * Where registrants sign up. `sahaj-atlas` = handled natively in the Atlas app
 * (registrations stored here); `external` = any third-party link (Meetup,
 * Eventbrite, Facebook, etc. all collapse into this).
 */
export const EVENT_REGISTRATION_MODE_OPTIONS = [
  { label: 'Sahaj Atlas', value: 'sahaj-atlas' },
  { label: 'External', value: 'external' },
] as const
