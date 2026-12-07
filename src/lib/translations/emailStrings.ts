/**
 * Server-side resolution of the registrant-email copy held in the Sahaj Atlas
 * translations global (`emails` group).
 *
 * Templates receive already-resolved strings as props — a template never issues
 * a `payload.find`, so it stays pure and unit-testable.
 *
 * Two layers of fallback, which cover different failures:
 *
 * 1. **Payload's locale fallback** handles a locale that has never been
 *    translated: the whole JSON field is unset, so Payload substitutes the
 *    English field wholesale.
 * 2. **`EMAIL_STRING_DEFAULTS`** handles the rest — a *partially* translated
 *    locale (Payload falls back per field, not per key, so a blob that exists
 *    but omits a key would otherwise yield `undefined`), a key an editor never
 *    filled in, and a fresh install where the global is empty.
 */

import type { Payload, PayloadRequest } from 'payload'

import { markText } from '@/lib/livePreview/translationPreview'
import { DEFAULT_LOCALE, type LocaleCode } from '@/lib/locales'

/**
 * English source copy, and the last-resort fallback for any key.
 *
 * `%{...}` placeholders match the interpolation convention already used
 * throughout `translationsSchema.json`.
 */
export const EMAIL_STRING_DEFAULTS = {
  confirmation_subject: "You're registered for %{event}",
  confirmation_heading: "You're registered",
  confirmation_intro: 'Hi %{name}, your place is confirmed. Here are the details.',
  when_label: 'When',
  where_label: 'Where',
  online_cta: 'Join the class online',
  online_link_hint: "If the button doesn't work, copy this link into your browser:",
  directions_cta: 'Get Directions',
  about_label: 'What to expect',
  contact_label: 'Your host',
  // Plural family for a limited-run course's session count, read as
  // `t('sessions_count', { count })`. English needs only `one`/`other`;
  // `few`/`many` are defined so a locale that uses them (ru/uk/cs) still falls
  // back to sensible English when a translator leaves the extra form blank —
  // `withDefaults` fills blanks from these defaults. `%{count}` = the number.
  sessions_count_one: '%{count} session',
  sessions_count_few: '%{count} sessions',
  sessions_count_many: '%{count} sessions',
  sessions_count_other: '%{count} sessions',
  footer_reason: 'You received this email because you registered for this class.',
  footer_website: 'Visit %{name}',
  // Session reminder (sent 24h before an occurrence). Reuses the labels above
  // (when/where/contact/CTAs) and adds only its own chrome.
  reminder_subject: 'Reminder: %{event} is tomorrow',
  reminder_heading: 'Your class is tomorrow',
  reminder_intro: 'Hi %{name}, a quick reminder about your upcoming class.',
  reminder_footer_reason: 'You received this reminder because you registered for this class.',
  // Post-event follow-up (sent once, after the registered occurrence passed).
  followup_subject: 'Did %{event} take place?',
  followup_heading: 'How was %{event}?',
  followup_intro: 'Hi %{name}, you recently registered for %{event}.',
  followup_ask:
    'This listing hasn’t been verified by a local coordinator yet, so your answer really helps: did this class actually take place?',
  followup_confirm_cta: 'Yes, it took place',
  followup_deny_cta: 'No — I couldn’t find it',
  followup_footer_reason: 'You received this because you registered for this class.',
  unsubscribe_cta: 'Unsubscribe from these reminders',
  // Unsubscribe landing page, rendered in the registration's stored locale.
  unsubscribe_heading: 'Unsubscribe from reminders',
  unsubscribe_intro:
    'Stop receiving reminder emails for %{event}? You will stay registered — only the reminders stop.',
  unsubscribe_confirm_cta: 'Unsubscribe',
  unsubscribe_working: 'Unsubscribing…',
  unsubscribe_done_title: 'You have been unsubscribed',
  unsubscribe_done_message:
    'You will not receive any more reminders for this class. You are still registered.',
  unsubscribe_error_title: 'Something went wrong',
  unsubscribe_error_message:
    'We could not process your request. Please try again in a little while.',
  // ⚠ Read from the global's `event.recurrence` group, not `emails`: the Atlas
  // widget renders schedules from those same keys, so a translator writes each
  // once. English here mirrors SahajAtlasWeb `src/config/translations.en.json`.
  recurrence_daily: 'Every day',
  recurrence_daily_n: 'Every %{interval} days',
  recurrence_weekly_1: 'Every %{weekday}',
  recurrence_weekly_2: 'Every 2nd %{weekday}',
  recurrence_weekly_n: 'Every %{interval} weeks on %{weekday}',
  recurrence_weekly_multi: 'Every %{weekdays}',
  recurrence_monthly_1st: '1st %{weekday} of every month',
  recurrence_monthly_2nd: '2nd %{weekday} of every month',
  recurrence_monthly_3rd: '3rd %{weekday} of every month',
  recurrence_monthly_4th: '4th %{weekday} of every month',
  recurrence_monthly_last: 'Last %{weekday} of every month',
  recurrence_monthly_date: 'On day %{day} of every month',
} as const

export type EmailStringKey = keyof typeof EMAIL_STRING_DEFAULTS
export type EmailStrings = Record<EmailStringKey, string>

const RECURRENCE_PREFIX = 'recurrence_'

/**
 * The keys above that the `emails` group itself declares.
 *
 * ⚠ The table spans two groups, so a writer that fills `emails` from the whole
 * of it would store twelve keys in a group that does not declare them — unread
 * by the admin, which renders from the schema, and so a translator row nobody
 * ever sees for copy the mail does render.
 * `seeds/translations/import.ts` fills blanks from this subset for that reason.
 */
export const EMAILS_GROUP_DEFAULTS: Record<string, string> = Object.fromEntries(
  Object.entries(EMAIL_STRING_DEFAULTS).filter(([key]) => !key.startsWith(RECURRENCE_PREFIX)),
)

/** Where the in-flight translations load is stashed on `req.context`. */
const CACHE_KEY = 'registrationEmailStrings'

/** Merge the global's `emails` and `event.recurrence` blobs over the English defaults. */
function withDefaults(translations: unknown): EmailStrings {
  return mergeEmailStrings(EMAIL_STRING_DEFAULTS, translations)
}

/**
 * Merge the global's `emails` and `event.recurrence` blobs over `base`, key by
 * key: a blank or missing key keeps the base's string.
 */
export function mergeEmailStrings(base: EmailStrings, translations: unknown): EmailStrings {
  const asRecord = (value: unknown) =>
    (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const root = asRecord(translations)
  const emails = asRecord(root.emails)
  const recurrence = asRecord(asRecord(root.event).recurrence)
  const resolved = { ...base }

  for (const key of Object.keys(EMAIL_STRING_DEFAULTS) as EmailStringKey[]) {
    const value = key.startsWith(RECURRENCE_PREFIX)
      ? recurrence[key.slice(RECURRENCE_PREFIX.length)]
      : emails[key]
    if (typeof value === 'string' && value.trim()) resolved[key] = value
  }

  return resolved
}

const PLURAL_FORM = /_(zero|one|two|few|many|other)$/

/**
 * The key a translator edits one of these strings under: `recurrence_*` lives
 * in the `event.recurrence` group, and a plural form belongs to its base key.
 */
export function emailStringSchemaKey(key: EmailStringKey): string {
  if (key.startsWith(RECURRENCE_PREFIX))
    return `event.recurrence.${key.slice(RECURRENCE_PREFIX.length)}`

  return `emails.${key.replace(PLURAL_FORM, '')}`
}

/**
 * {@link mergeEmailStrings}, with every resolved value carrying its key's
 * invisible mark so a translation preview can outline the one being edited.
 *
 * ⚠ **Only a preview session may call this** — a mark makes an empty string
 * non-empty and adds characters a `.length` or a comparison will see
 * (`@/lib/livePreview/translationPreview`). Nothing that delivers mail marks.
 */
export function markEmailStrings(base: EmailStrings, translations: unknown): EmailStrings {
  const merged = mergeEmailStrings(base, translations)

  return Object.fromEntries(
    Object.entries(merged).map(([key, value]) => [
      key,
      markText(value, emailStringSchemaKey(key as EmailStringKey)),
    ]),
  ) as EmailStrings
}

/**
 * Resolve every registrant-email string for a locale.
 *
 * Never throws: a failed global read logs and yields the English defaults,
 * because a missing translation must not stop a confirmation email from going out.
 *
 * @param locale - Registrant's locale; defaults to `en`.
 * @param req - Forwarded so the read joins the caller's transaction, and so the
 *   per-request memo below is scoped to it.
 */
export async function resolveEmailStrings(args: {
  payload: Payload
  locale?: LocaleCode | null
  req?: PayloadRequest
}): Promise<EmailStrings> {
  const { payload, locale, req } = args
  const targetLocale = locale ?? DEFAULT_LOCALE

  // Memoize the in-flight promise (not the resolved value) per locale. A
  // resolved-value cache stampedes when several sends run concurrently in one
  // request — each clears the "not cached yet" check before the first settles.
  const ctx = (req?.context ?? {}) as Record<string, unknown>
  const cacheKey = `${CACHE_KEY}:${targetLocale}`
  const cached = ctx[cacheKey] as Promise<EmailStrings> | undefined
  if (cached) return cached

  const load = (async () => {
    try {
      const translations = await payload.findGlobal({
        slug: 'sy-atlas-translations',
        locale: targetLocale,
        depth: 0,
        req,
      })
      return withDefaults(translations)
    } catch (error) {
      payload.logger.debug({
        msg: 'Failed to read sy-atlas-translations emails group; using English defaults',
        locale: targetLocale,
        error,
      })
      return { ...EMAIL_STRING_DEFAULTS } as EmailStrings
    }
  })()

  if (req) {
    ctx[cacheKey] = load
    req.context = ctx
    // Evict on failure so a transient error doesn't poison the rest of the request.
    void load.catch(() => {
      if (ctx[cacheKey] === load) delete ctx[cacheKey]
    })
  }

  return load
}
