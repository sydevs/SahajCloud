/**
 * Server-side resolution of the registrant-email copy held in the Sahaj Atlas
 * translations global: its `emails` group, and the `event.recurrence`
 * sentences the widget renders schedules from, so a translator writes each
 * once.
 *
 * Templates receive already-resolved strings as props — a template never issues
 * a `payload.find`, so it stays pure and unit-testable. Every string comes
 * through the one resolver (`./read.ts`): the locale's override, its machine
 * translation, then English, whose copy is the schema's `default`.
 */

import type { Payload, PayloadRequest } from 'payload'

import { markText } from '@/lib/livePreview/translationPreview'
import { DEFAULT_LOCALE, type LocaleCode } from '@/lib/locales'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

import { machineFileFor } from './availableLocales'
import { isRecord, type Doc } from './catalog'
import { englishOverrides, readTranslations, translationLeavesOf, type ReadContext } from './read'
import { resolveDocument, type TranslationLayers } from './resolve'

const SLUG = 'sy-atlas-translations'

/**
 * The `emails` group's storage keys — a plural key's whole CLDR family — and
 * the `event.recurrence` keys, read here as `recurrence_<key>`. Names only:
 * each one's copy is declared in the schema, which a unit spec holds this
 * list to.
 */
export const EMAIL_STRING_KEYS = [
  'confirmation_subject',
  'confirmation_heading',
  'confirmation_intro',
  'when_label',
  'where_label',
  'online_cta',
  'online_link_hint',
  'directions_cta',
  'about_label',
  'contact_label',
  'sessions_count_one',
  'sessions_count_few',
  'sessions_count_many',
  'sessions_count_other',
  'footer_reason',
  'footer_website',
  'reminder_subject',
  'reminder_heading',
  'reminder_intro',
  'reminder_footer_reason',
  'unsubscribe_cta',
  'followup_subject',
  'followup_heading',
  'followup_intro',
  'followup_ask',
  'followup_confirm_cta',
  'followup_deny_cta',
  'followup_footer_reason',
  'unsubscribe_heading',
  'unsubscribe_intro',
  'unsubscribe_confirm_cta',
  'unsubscribe_working',
  'unsubscribe_done_title',
  'unsubscribe_done_message',
  'unsubscribe_error_title',
  'unsubscribe_error_message',
  'recurrence_daily',
  'recurrence_daily_n',
  'recurrence_weekly_1',
  'recurrence_weekly_2',
  'recurrence_weekly_n',
  'recurrence_weekly_multi',
  'recurrence_monthly_1st',
  'recurrence_monthly_2nd',
  'recurrence_monthly_3rd',
  'recurrence_monthly_4th',
  'recurrence_monthly_last',
  'recurrence_monthly_date',
] as const

export type EmailStringKey = (typeof EMAIL_STRING_KEYS)[number]
export type EmailStrings = Record<EmailStringKey, string>

const RECURRENCE_PREFIX = 'recurrence_'
const PLURAL_FORM = /_(zero|one|two|few|many|other)$/

const groupIn = (value: unknown, key: string): Doc =>
  isRecord(value) && isRecord(value[key]) ? value[key] : {}

/**
 * The email copy in one resolved document. A plural form the locale's grammar
 * does not use (English `few`) reads its `other`, so every key is a string.
 */
export function emailStringsFrom(translations: unknown): EmailStrings {
  const emails = groupIn(translations, 'emails')
  const recurrence = groupIn(groupIn(translations, 'event'), 'recurrence')
  const strings = {} as EmailStrings
  for (const key of EMAIL_STRING_KEYS) {
    const value = key.startsWith(RECURRENCE_PREFIX)
      ? recurrence[key.slice(RECURRENCE_PREFIX.length)]
      : emails[key]
    strings[key] = typeof value === 'string' ? value : ''
  }
  for (const key of EMAIL_STRING_KEYS) {
    if (strings[key] || !PLURAL_FORM.test(key)) continue
    strings[key] = strings[key.replace(PLURAL_FORM, '_other') as EmailStringKey]
  }
  return strings
}

/** The email copy a reader of these layers gets. */
function emailStringsWith(payload: Payload, layers: TranslationLayers): EmailStrings {
  return emailStringsFrom(resolveDocument(translationLeavesOf(payload, SLUG), layers))
}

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
 * Each string carrying its key's invisible mark, so a translation preview can
 * outline the one being edited.
 *
 * ⚠ **Only a preview session may call this** — a mark makes an empty string
 * non-empty and adds characters a `.length` or a comparison will see
 * (`@/lib/livePreview/translationPreview`). Nothing that delivers mail marks.
 */
export function markEmailStrings(strings: EmailStrings): EmailStrings {
  return Object.fromEntries(
    Object.entries(strings).map(([key, value]) => [
      key,
      markText(value, emailStringSchemaKey(key as EmailStringKey)),
    ]),
  ) as EmailStrings
}

/**
 * What an email preview shows in `locale`: the edit form's unsaved `data` over
 * what a reader of the locale would otherwise get, each string marked.
 */
export async function emailPreviewStrings(
  context: ReadContext,
  locale: LocaleCode,
  data: unknown,
): Promise<EmailStrings> {
  return markEmailStrings(
    emailStringsWith(context.payload, {
      override: isRecord(data) ? data : null,
      machine: machineFileFor(SLUG, locale),
      // In English the form is the English, over the schema's default alone.
      englishOverride: locale === DEFAULT_LOCALE ? null : await englishOverrides(context, SLUG),
      english: true,
    }),
  )
}

/**
 * Resolve every registrant-email string for a locale.
 *
 * Never throws: a failed global read logs and yields what code supplies (the
 * machine translation over the schema's English), because a missing
 * translation must not stop a confirmation email from going out.
 *
 * @param locale - Registrant's locale; defaults to `en`.
 * @param req - Forwarded so the read joins the caller's transaction, and so the
 *   per-request memo is scoped to it.
 */
export async function resolveEmailStrings(args: {
  payload: Payload
  locale?: LocaleCode | null
  req?: PayloadRequest
}): Promise<EmailStrings> {
  const { payload, locale, req } = args
  const targetLocale = locale ?? DEFAULT_LOCALE

  const load = async () => {
    try {
      return emailStringsFrom(await readTranslations({ payload, req }, SLUG, targetLocale))
    } catch (error) {
      payload.logger.warn({
        msg: 'Failed to read sy-atlas-translations; emails use what code supplies',
        locale: targetLocale,
        error,
      })
      return emailStringsWith(payload, {
        override: null,
        machine: machineFileFor(SLUG, targetLocale),
        englishOverride: null,
        english: true,
      })
    }
  }
  return req ? memoizeOnRequest(req, `registrationEmailStrings:${targetLocale}`, load) : load()
}
