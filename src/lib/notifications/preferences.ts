/**
 * What a manager can be notified about, how often, and by what route.
 *
 * The `NotificationPreferences` field renders one row per `NOTIFICATION_TYPES`
 * entry and adapts entirely from here, so adding or removing a type needs no
 * component change. The digest run, the proposal delivery, the invitation mail
 * and `Managers.contactDetails` read the same vocabulary, which is why it is
 * here rather than in the field's folder (`src/CLAUDE.md` rule 4). The helpers
 * are pure — no React, no Payload — so the field's `defaultValue`/`validate`
 * reuse them and a unit spec calls them directly.
 *
 * ⚠ **Keep this module free of runtime imports.** `NotificationPreferencesField`
 * is a `'use client'` component and value-imports from here, so anything added
 * at the top level lands in an admin browser chunk. The column's `jsonSchema`
 * lives beside its field in `Managers.ts` for that reason — declaring it here
 * would ship `zod` and a `toJSONSchema` call to the browser to describe a shape
 * only the server validates. `ManagerRole` is a type-only import, so it is
 * erased.
 */
import type { ManagerRole } from '@/lib/notifications/managerRoles'
import type { NotificationPreferences } from '@/payload-types'

export const NEVER_FREQUENCY = 'Never'
export const DEFAULT_NOTIFICATION_METHOD = 'email'

/**
 * The messaging platforms a manager can be reached on, and how each is named.
 *
 * `Managers.contactDetails.platform` offers these and the preferences table
 * names a chosen one with them, so a platform added here is named at both.
 */
export const CONTACT_PLATFORMS = [
  { label: 'WhatsApp', value: 'whatsapp' },
  { label: 'Telegram', value: 'telegram' },
  { label: 'WeChat', value: 'wechat' },
] as const

/**
 * What a delivery method is called. A stored method no longer offered — a
 * platform the manager has removed, or one this vocabulary has retired — keeps
 * its own value, since the row still sends there.
 */
export function notificationMethodLabel(method: string): string {
  if (method === DEFAULT_NOTIFICATION_METHOD) return 'Email'
  return CONTACT_PLATFORMS.find((platform) => platform.value === method)?.label ?? method
}

interface NotificationTypeShape<Key extends string = string> {
  key: Key
  title: string
  description: string
  frequencyOptions: readonly string[]
  /**
   * The pace a manager who never saved this row is on.
   *
   * ⚠ **Not `frequencyOptions[0]`.** The two agree for most rows and must not
   * be collapsed: `new_proposals` offers Immediate first, because a proposal
   * someone is waiting on is worth the interruption if you want it, and still
   * defaults to Daily, because most managers do not.
   */
  defaultFrequency: string
  /** Which roles the row applies to — a manager holding none never sees it. */
  roles: readonly ManagerRole[]
}

const EVERYONE: readonly ManagerRole[] = ['program', 'region', 'service', 'admin']

/** The hats that look after events. A website's or app's managers look after its map. */
const EVENT_ROLES: readonly ManagerRole[] = ['program', 'region', 'admin']

/**
 * One flat list of seven rows, with no role headings.
 *
 * ⚠ **A row is shown by role, not by heading.** Grouping them under "Program
 * manager" / "Region manager" asks a reader to work out which of those they are
 * — and one manager is often two of them. `roles` does that filtering instead,
 * so each manager sees the rows that can actually send them something.
 */
export const NOTIFICATION_TYPES = [
  {
    key: 'invitation',
    title: 'New responsibilities',
    description:
      "Sent when you're made the contact person for a class, or given a region, website, app, page or role",
    frequencyOptions: ['Immediate', NEVER_FREQUENCY],
    defaultFrequency: 'Immediate',
    roles: EVERYONE,
  },
  {
    key: 'event_verification',
    title: 'Re-verification period',
    description:
      "How often we ask you to confirm the details of the classes you're the contact person for",
    frequencyOptions: ['Monthly', '3 Months', '6 Months', '9 Months'],
    defaultFrequency: '3 Months',
    roles: ['program'],
  },
  {
    key: 'event_registration',
    title: 'New registrations',
    description: 'Sent when seekers sign up for an event you run',
    frequencyOptions: ['Immediate', 'Daily', 'Weekly', NEVER_FREQUENCY],
    defaultFrequency: 'Daily',
    roles: ['program'],
  },
  {
    key: 'new_proposals',
    title: 'New proposals',
    description: 'Sent when a visitor proposes a new event, or a change to one',
    frequencyOptions: ['Immediate', 'Daily', 'Weekly', 'Monthly', NEVER_FREQUENCY],
    defaultFrequency: 'Daily',
    roles: EVENT_ROLES,
  },
  {
    key: 'open_items',
    title: 'Open items',
    description: 'A summary of everything waiting for you, most urgent first',
    frequencyOptions: ['Weekly', 'Monthly', NEVER_FREQUENCY],
    defaultFrequency: 'Monthly',
    roles: EVERYONE,
  },
  {
    key: 'refused_signups',
    title: 'Refused sign-ups',
    description: 'Sent when the spam check refuses an event sign-up',
    frequencyOptions: ['Daily', 'Weekly', 'Monthly', NEVER_FREQUENCY],
    defaultFrequency: 'Daily',
    roles: ['admin'],
  },
  {
    key: 'statistics',
    title: 'Statistics',
    description: 'How your events and regions are doing, and what changed',
    frequencyOptions: ['Monthly', NEVER_FREQUENCY],
    defaultFrequency: 'Monthly',
    roles: EVENT_ROLES,
  },
] as const satisfies readonly NotificationTypeShape[]

/** A preference row's key — a misspelling at any reader is a type error, not a silent `Never`. */
export type NotificationKey = (typeof NOTIFICATION_TYPES)[number]['key']

export type NotificationType = NotificationTypeShape<NotificationKey>

/** One notification type by key, or nothing for a key nothing declares. */
function notificationType(key: NotificationKey): NotificationType | undefined {
  return (NOTIFICATION_TYPES as readonly NotificationType[]).find((type) => type.key === key)
}

/**
 * The rows one manager sees, in declaration order.
 *
 * A manager holding no role at all — a fresh account with nothing assigned —
 * sees nothing, which is honest: nothing can send them anything yet.
 */
export function notificationTypesFor(roles: readonly ManagerRole[]): NotificationType[] {
  return NOTIFICATION_TYPES.filter((type) => type.roles.some((role) => roles.includes(role)))
}

/**
 * The pace a manager is on for one key.
 *
 * ⚠ **The one resolver, read by the field, the digest job and
 * `deliverProposal`.** The column's own DEFAULT reaches new rows only, so every
 * manager who predates a row — or whose stored preferences were written before
 * it existed — has no value for it at all. Each reader falling back for itself
 * is how a job sent daily while the preferences screen showed blank (#1052's
 * Medium finding); a key nothing declares has no default, and reads as `Never`.
 */
export function notificationFrequency(
  preferences: NotificationPreferences | null | undefined,
  key: NotificationKey,
): string {
  return (
    preferences?.[key]?.frequency || (notificationType(key)?.defaultFrequency ?? NEVER_FREQUENCY)
  )
}

/**
 * Frequencies whose delivery is a scheduled digest run rather than an immediate
 * send (#588, shipped in #589).
 */
const SUMMARY_FREQUENCIES = ['Daily', 'Weekly', 'Monthly'] as const

export type SummaryFrequency = (typeof SUMMARY_FREQUENCIES)[number]

/**
 * Whether a stored pace is one a digest run sends on.
 *
 * The narrowing is the point: the digest's `PACES` is keyed by
 * `SummaryFrequency`, so a fourth cadence is a compile error there rather than
 * a manager nobody mails.
 */
export function isSummaryFrequency(frequency: string): frequency is SummaryFrequency {
  return (SUMMARY_FREQUENCIES as readonly string[]).includes(frequency)
}

/**
 * Seed value for a fresh manager: every row at its own default, with the
 * `email` method (which needs no contactDetails). A row defaulting to "Never"
 * ships with no method.
 */
export function buildDefaultNotificationPreferences(
  types: readonly NotificationType[] = NOTIFICATION_TYPES,
): NotificationPreferences {
  const prefs: NotificationPreferences = {}
  for (const type of types) {
    const frequency = type.defaultFrequency
    prefs[type.key] = {
      frequency,
      method: frequency === NEVER_FREQUENCY ? '' : DEFAULT_NOTIFICATION_METHOD,
    }
  }
  return prefs
}

/**
 * Every configured preference requires a delivery method unless its frequency
 * is "Never". Returns an error message naming the offending types, or `true`.
 *
 * This is a cross-key rule the JSON Schema cannot state, so it stays a custom
 * `validate` — composed with the built-in one at the call site, never replacing
 * it (see `Managers.notificationPreferences`).
 */
export function validateNotificationPreferences(
  value: unknown,
  types: readonly NotificationType[] = NOTIFICATION_TYPES,
): true | string {
  if (!value || typeof value !== 'object') return true

  const prefs = value as NotificationPreferences
  // Keyed by `string`, not `NotificationKey`: this walks the keys a manager has
  // STORED, which still carry rows the vocabulary has since retired.
  const titleByKey = new Map<string, string>(types.map((type) => [type.key, type.title]))
  const missing: string[] = []

  for (const [key, pref] of Object.entries(prefs)) {
    if (!pref) continue
    if (pref.frequency && pref.frequency !== NEVER_FREQUENCY && !pref.method) {
      missing.push(titleByKey.get(key) ?? key)
    }
  }

  if (missing.length > 0) {
    return `Select a notification method for: ${missing.join(', ')}`
  }
  return true
}
