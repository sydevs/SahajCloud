/**
 * One SYCenters centre as the `events` fields the sync writes.
 *
 * A centre is a weekly class: `time_day` at `time_hour`, with no end. Its copy
 * comes in English plus, where SYCenters has it, one local language
 * (`translation`), and each becomes that language's translation row.
 */

import type { Centre } from './api'
import type { IndiaState } from './india'

import { Temporal } from '@js-temporal/polyfill'

import { WEEKDAY_OPTIONS } from '@/fields/scheduleFields'
import { getLanguageOptions } from '@/lib/locales'
import type { GeocodedLocation } from '@/lib/mapbox/geocoder'
import { makeManualMapboxId } from '@/lib/mapbox/manualLocation'
import { plainTextToLexical } from '@/lib/richEditor/plainTextToLexical'
import { localWallTimeToInstant } from '@/lib/schedule/time'
import type { SupportedTimezones } from '@/payload-types'

export const SYNC_SOURCE = 'sycenters'

type Weekday = (typeof WEEKDAY_OPTIONS)[number]['value']

const WEEKDAYS: Record<string, Weekday> = {
  MONDAY: 'MO',
  TUESDAY: 'TU',
  WEDNESDAY: 'WE',
  THURSDAY: 'TH',
  FRIDAY: 'FR',
  SATURDAY: 'SA',
  SUNDAY: 'SU',
}

/** The Events limits a centre's free text is cut to, rather than refused for. */
const VENUE_MAX = 100
const CONTACT_MAX = 100

const LANGUAGE_CODES = new Set(getLanguageOptions().map(({ value }) => value))

export type CentreDataResult =
  { ok: true; data: Record<string, unknown> } | { ok: false; errors: string[] }

export interface CentreDataArgs {
  centre: Centre
  state: IndiaState
  location: GeocodedLocation
  timezone: SupportedTimezones
  /** Today in the class's own zone, which the first meeting is counted from. */
  today: Temporal.PlainDate
  regionId: number
  /**
   * The schedule already stored, when it still meets on the same day at the
   * same time: kept as it is, so an unchanged class is not moved to a new first date.
   */
  keepSchedule?: boolean
}

/** The fields a create and an update both write. The stage and the publish state are the create's. */
export function centreEventData(args: CentreDataArgs): CentreDataResult {
  const { centre, location, regionId } = args
  const schedule = args.keepSchedule ? null : weeklySchedule(args)
  if (schedule && !schedule.ok) return { ok: false, errors: [schedule.error] }

  const local = localLanguage(centre, args.state)
  const languages = local ? ['en', local] : ['en']
  const localFields = centre.translation?.fields
  const phone = clip(centre.contact_1_phone, CONTACT_MAX)
  const email = validEmail(centre.contact_1_email)
  const registrationUrl = httpUrl(centre.registration_url)

  return {
    ok: true,
    data: {
      syncSource: SYNC_SOURCE,
      syncId: String(centre.id),
      languages,
      eventType: 'offline',
      inactive: false,
      region: regionId,
      ...(schedule ? { schedule: schedule.schedule } : {}),
      descriptionTranslations: rows(
        [
          ['en', centre.description],
          [local, localFields?.description],
        ],
        (html) => plainTextToLexical(htmlToText(html)),
      ),
      website: httpUrl(centre.website),
      address: {
        mapboxId: makeManualMapboxId(`${SYNC_SOURCE}-${centre.id}`),
        venueNameTranslations: rows(
          [
            ['en', centre.name],
            [local, localFields?.name],
          ],
          (name) => clip(venueOf(name), VENUE_MAX),
        ),
        street: firstLine(centre.address),
        country: 'IN',
        region: location.state?.name ?? args.state.name,
        city: location.placeName ?? centre.city ?? null,
        latitude: location.latitude,
        longitude: location.longitude,
      },
      allowContact: Boolean(phone || email),
      contactName: clip(centre.contact_1_name, CONTACT_MAX),
      contactPhone: phone,
      contactEmail: email,
      registrationMode: registrationUrl ? 'external' : 'sahaj-atlas',
      externalRegistrationUrl: registrationUrl,
    },
  }
}

/** The weekly meeting, first held on the next such day from today. */
function weeklySchedule({ centre, timezone, today }: CentreDataArgs) {
  const weekday = WEEKDAYS[centre.time_day?.toUpperCase() ?? '']
  if (!weekday) return { ok: false as const, error: `no meeting day ("${centre.time_day ?? ''}")` }
  const time = wallTime(centre.time_hour)
  if (!time) return { ok: false as const, error: `no meeting time ("${centre.time_hour ?? ''}")` }
  const dayIndex = WEEKDAY_OPTIONS.findIndex(({ value }) => value === weekday) + 1
  const first = today.add({ days: (dayIndex - today.dayOfWeek + 7) % 7 })
  return {
    ok: true as const,
    schedule: {
      firstDate: localWallTimeToInstant(first.toString(), time, timezone, 'shift'),
      firstDate_tz: timezone,
      recurrenceType: 'WEEKLY',
      interval: 1,
      weekdays: [weekday],
    },
  }
}

/** Whether a stored schedule already meets on the centre's day at its time. */
export function meetsAsCentre(
  stored: { weekdays?: null | string[]; firstDate?: null | string; firstDate_tz?: null | string },
  centre: Centre,
): boolean {
  const weekday = WEEKDAYS[centre.time_day?.toUpperCase() ?? '']
  const time = wallTime(centre.time_hour)
  if (!weekday || !time || !stored.firstDate || !stored.firstDate_tz) return false
  if (stored.weekdays?.length !== 1 || stored.weekdays[0] !== weekday) return false
  const local = Temporal.Instant.from(stored.firstDate).toZonedDateTimeISO(stored.firstDate_tz)
  return wallTime(local.hour * 100 + local.minute) === time
}

/** `1830` as `18:30`, or null for anything that is no time of day. */
function wallTime(hhmm: null | number | undefined): null | string {
  if (hhmm == null || hhmm < 0) return null
  const hours = Math.floor(hhmm / 100)
  const minutes = hhmm % 100
  if (hours > 23 || minutes > 59) return null
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/** The centre's own local language, else its state's, and never English twice. */
function localLanguage(centre: Centre, state: IndiaState): null | string {
  const code = centre.translation?.locale?.toLowerCase()
  const local = code && LANGUAGE_CODES.has(code) ? code : state.language
  return local && local !== 'en' ? local : null
}

/** One translation row per language that has a value. */
function rows<V>(
  entries: [null | string, null | string | undefined][],
  convert: (text: string) => V | null | undefined,
): { language: string; value: V }[] {
  return entries.flatMap(([language, text]) => {
    const value = language && text?.trim() ? convert(text) : null
    return language && value != null ? [{ language, value }] : []
  })
}

/** "Pune:Sahakar Nagar" names the venue after the town. */
function venueOf(name: string): string {
  const colon = name.indexOf(':')
  return (colon === -1 ? name : name.slice(colon + 1)).trim()
}

/** The English line of an address SYCenters often follows with the same in local script. */
function firstLine(text: null | string | undefined): null | string {
  return (
    text
      ?.split(/\r\n|\r|\n/)
      .map((line) => line.trim())
      .find(Boolean) ?? null
  )
}

function clip(text: null | string | undefined, max: number): null | string {
  const trimmed = text?.trim()
  if (!trimmed) return null
  return trimmed.length > max ? `${trimmed.slice(0, max - 1).trimEnd()}…` : trimmed
}

function validEmail(text: null | string | undefined): null | string {
  const trimmed = text?.trim()
  return trimmed && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) ? trimmed : null
}

/** A web address, given a scheme where SYCenters wrote none; null for anything else. */
export function httpUrl(text: null | string | undefined): null | string {
  const trimmed = text?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(trimmed) ? trimmed : `https://${trimmed}`)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null
  } catch {
    return null
  }
}

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
}

/**
 * SYCenters' description HTML as paragraphs of plain text.
 *
 * shortcut: bold, italics and links are dropped, which its short directions
 * rarely use. Convert to Lexical with formatting (`convertHTMLToLexical` needs
 * a DOM, and jsdom is a dev dependency) if a description ever needs them.
 */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '• ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, code: string) => {
      if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? entity
      const point =
        code[1]?.toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
      return Number.isFinite(point) ? String.fromCodePoint(point) : entity
    })
    .replace(/ /g, ' ')
}
