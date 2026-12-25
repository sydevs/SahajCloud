import type { EventTitleSlot } from './compose'
import type { PayloadRequest } from 'payload'

import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'
import { readTranslations } from '@/lib/translations/read'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

import {
  addressPlaceName,
  composeEventTitleFromPlace,
  EVENT_TITLE_DEFAULTS,
  titleSlotForSchedule,
} from './compose'

/**
 * Resolving an event's auto-title against the database — the impure half of
 * this folder (`compose.ts` is the pure half).
 */

/** Where each locale's in-flight `sy-atlas-translations` load is stashed on `req.context`. */
const CACHE_KEY = 'eventTitleTemplates'

/** Prefix for the per-region name loads stashed alongside it. */
const REGION_NAME_KEY = 'eventTitleRegionName'

/**
 * Load the auto-title templates for `locale` from the Sahaj Atlas translations
 * global at most once per request and locale, shared across many events being
 * read or saved. Each slot falls back to its English default independently, so
 * a partially translated locale still yields a complete set.
 *
 * The listing-quality tier reads the same set, to tell a title the auto-fill
 * wrote from one a manager typed (#611), so one memo key serves both.
 */
export async function resolveTitleTemplates(
  req: PayloadRequest,
  locale: string = DEFAULT_LOCALE,
): Promise<Record<EventTitleSlot, string>> {
  return memoizeOnRequest(req, `${CACHE_KEY}:${locale}`, async () => {
    try {
      const translations = await readTranslations(
        { payload: req.payload, req },
        'sy-atlas-translations',
        locale,
      )
      const stored = (translations as { event?: { auto_title?: Record<string, unknown> } }).event
        ?.auto_title
      const resolved = { ...EVENT_TITLE_DEFAULTS }
      for (const slot of Object.keys(EVENT_TITLE_DEFAULTS) as EventTitleSlot[]) {
        const value = stored?.[slot]
        if (typeof value === 'string' && value.trim()) resolved[slot] = value
      }
      return resolved
    } catch (error) {
      req.payload.logger.debug({
        msg: 'Failed to read sy-atlas-translations event.auto_title; using defaults',
        error,
      })
      return { ...EVENT_TITLE_DEFAULTS }
    }
  })
}

/**
 * The place an auto-title names: the venue, else the street, else the region the
 * event hangs off — an online event has no address at all. The region read
 * forwards no `req`: it runs in an `afterRead`, and on a write's response joining
 * the open transaction lets a failed read roll the write back (`src/collections/AGENTS.md`).
 */
async function resolveTitlePlace(
  address: unknown,
  region: unknown,
  req: PayloadRequest,
  locale: string = DEFAULT_LOCALE,
  offered?: readonly string[],
): Promise<string> {
  const fromAddress = addressPlaceName(address, locale, offered)
  if (fromAddress) return fromAddress

  const id = relationId(region)
  if (id === null) return ''

  return memoizeOnRequest(req, `${REGION_NAME_KEY}:${id}:${locale}`, async () => {
    try {
      const doc = await req.payload.findByID({
        collection: 'regions',
        id,
        depth: 0,
        // The atlas names a region per locale, so the English `label` names it in English.
        locale: isValidLocale(locale) ? locale : DEFAULT_LOCALE,
        select: { name: true, placeName: true },
        overrideAccess: true,
      })
      return (doc.placeName || doc.name || '').trim()
    } catch (error) {
      req.payload.logger.debug({ msg: 'Failed to read the event’s region name', error })
      return ''
    }
  })
}

/**
 * The title an event with no title of its own is read with, in `locale`:
 * "<Morning|Afternoon|Evening> Meditation at <place>". Returns `null` when
 * there is nothing to name it after.
 */
export async function autoEventTitle(args: {
  address?: unknown
  region?: unknown
  schedule?: unknown
  /** The languages the class is offered in, for the venue name's own fallback. */
  languages?: readonly string[]
  req: PayloadRequest
  locale?: string
}): Promise<string | null> {
  const locale = args.locale ?? DEFAULT_LOCALE
  const place = await resolveTitlePlace(args.address, args.region, args.req, locale, args.languages)
  if (!place) return null
  const templates = await resolveTitleTemplates(args.req, locale)
  return composeEventTitleFromPlace(templates[titleSlotForSchedule(args.schedule)], place)
}
