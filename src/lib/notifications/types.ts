import type {
  EventDetails,
  EventListingProgress,
  EventManagerContact,
  EventSuggestion,
  RegionManagerContact,
  ReminderAudience,
  ReminderLevel,
} from '@/emails/EventVerificationEmail'
import type { Manager } from '@/payload-types'

export type {
  EventDetails,
  EventListingProgress,
  EventManagerContact,
  EventSuggestion,
  RegionManagerContact,
  ReminderAudience,
  ReminderLevel,
}

/** Delivery channels. Only `email` is wired in v1; the rest are stubbed. */
export type NotificationChannel = 'email' | 'whatsapp' | 'telegram' | 'wechat'

/** The structured reminder content each channel formats. */
export interface ReminderPayload {
  eventTitle: string
  /** Escalation level — selects email copy. */
  level: ReminderLevel
  /** Whether this recipient is the event manager or a region manager. */
  audience: ReminderAudience
  /** Per-recipient tokenized verify link. */
  verifyUrl: string
  /** Per-recipient link that signs in to the event's admin page. */
  updateUrl: string
  /**
   * The event on the map, through the login plugin's follow route so the click
   * confirms the address — null when the event is unpublished.
   */
  eventUrl?: string | null
  /** Key event facts for the summary table (same for every recipient). */
  details?: EventDetails
  /**
   * How complete the listing is (#611), same for every recipient. The email
   * template decides who actually sees it. Absent = never checked.
   */
  listingProgress?: EventListingProgress
  /** Formatted date the event is / was unpublished (all levels). */
  deadline?: string
  /** Human duration the event has gone unverified. */
  sinceLastVerified: string
  /** The ancestor region linking a region manager to the event. */
  regionName?: string
  /** Event manager's contacts — included for region-manager recipients. */
  eventManager?: EventManagerContact
  /**
   * The nearest region manager above the event. Set on the event manager's own
   * copy only, which replies to them — a region manager's copy replies nowhere.
   */
  regionManager?: RegionManagerContact
}

/** A recipient resolved to a concrete channel + destination. */
export interface ResolvedRecipient {
  manager: Manager
  /** The event's own manager, or a region manager above it. */
  role: ReminderAudience
  channel: NotificationChannel
  /** Email address or platform handle the reminder goes to. */
  destination: string
  /** The region linking a region manager to the event (role `region`). */
  regionName?: string
}

/**
 * Who a registration notification goes to: the event's manager, on the channel
 * their own `event_registration` preference names.
 */
export interface RegistrationRecipient {
  /** The manager it goes to, whom its "See all signups" link signs in. */
  managerId: number
  /** Email address or messaging handle. */
  destination: string
  /** Display name for the greeting and the logs. */
  name: string
  channel: NotificationChannel
}
