import type { PayloadRequest, TaskConfig } from 'payload'

import { updateEventBookkeeping } from '@/lib/events/updateEventWithoutValidation'
import { ExpectedJobFailure } from '@/lib/jobs/expectedFailure'
import {
  baseLanguage,
  isValidLocale,
  localeLanguages,
  type LocaleCode,
  type LocalizedText,
} from '@/lib/locales'
import { lookupAddressNames, type PlaceNames } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import type { Event } from '@/payload-types'

import { localizedNames } from './localizedNames'
import { townNamesNear } from './townNames'

/**
 * Name an offline class's street and town in every locale (`localizedNames`).
 *
 * Queued by `queueAddressLocalization` when a published class gets a new address or new
 * languages, or is first published, and by the backfill script. The stored `mapboxId` is what
 * is looked up; a hand-typed street is copied into every locale from `sourceLocale`, and a
 * hand-typed town is named from the Mapbox town it matches near the pin (`townNamesNear`) — as
 * is an address whose id Mapbox no longer answers for, such as an interpolated one.
 *
 * ⚠ **A draft is left alone.** The write lands on the main row, so localizing a draft's
 * address would publish it; publishing queues this again.
 *
 * ⚠ **The write is guarded on the address it looked up**, so a manager who picks another
 * place while Mapbox answers keeps theirs, and the job their save queued names it.
 */
export const LocalizeEventAddress: TaskConfig<'localizeEventAddress'> = {
  slug: 'localizeEventAddress',
  label: 'Localize Event Address',
  retries: 2,
  inputSchema: [
    { name: 'eventId', type: 'number', required: true },
    { name: 'sourceLocale', type: 'text', required: true },
    // Copy the source everywhere even for a Mapbox address: a manager's edit.
    { name: 'copySource', type: 'checkbox' },
  ],
  outputSchema: [{ name: 'outcome', type: 'text', required: true }],
  handler: async ({ input, req }) => {
    const outcome = await localizeEventAddress({
      req,
      eventId: Number(input.eventId),
      sourceLocale: isValidLocale(input.sourceLocale) ? input.sourceLocale : 'en',
      copySource: Boolean(input.copySource),
    })
    return { output: { outcome } }
  },
}

/** The task's work, apart from its row, so the backfill script runs it too. */
export async function localizeEventAddress(args: {
  req: PayloadRequest
  eventId: number
  sourceLocale: LocaleCode
  copySource?: boolean
  /** The backfill memoizes this, since classes share addresses. */
  lookup?: typeof lookupAddressNames
  /** The backfill memoizes this too, since classes share towns. */
  townLookup?: typeof townNamesNear
}): Promise<'localized' | 'town' | 'copied' | 'skipped' | 'moved'> {
  const {
    req,
    eventId,
    sourceLocale,
    copySource = false,
    lookup = lookupAddressNames,
    townLookup = townNamesNear,
  } = args
  const payload = req.payload

  const event = (await payload.findByID({
    collection: 'events',
    id: eventId,
    locale: 'all',
    depth: 0,
    overrideAccess: true,
    disableErrors: true,
    req: localeIsolatedReq(req),
  })) as Event | null
  if (!event || event._status !== 'published' || event.eventType !== 'offline') return 'skipped'

  const address = event.address
  const mapboxId = address?.mapboxId
  if (!address || !mapboxId) return 'skipped'

  const street = address.street as unknown as LocalizedText | null
  const city = address.city as unknown as LocalizedText | null
  const source: PlaceNames = {
    street: street?.[sourceLocale] || street?.en || null,
    city: city?.[sourceLocale] || city?.en || null,
  }
  const offered = event.languages ?? []

  let found: Record<string, PlaceNames> | undefined
  if (!copySource && !isManualMapboxId(mapboxId)) {
    const named: readonly string[] = localeLanguages()
    const answer = await lookup({
      mapboxId,
      cityLanguages: named,
      // `languages` is the whole ISO 639-1 set, and `localizedNames` reads a
      // street only under a locale's own language — so an offered language no
      // locale has buys a permanent geocode (#893) nothing can show.
      streetLanguages: offered.filter((language) => named.includes(language)),
    })
    if (answer.status === 'found') found = answer.names
    else if (answer.status === 'unconfigured') {
      throw new ExpectedJobFailure('No Mapbox token is configured, so the address keeps its names.')
    } else if (answer.status === 'unavailable') {
      throw new Error(`Mapbox did not answer for event ${eventId}.`)
    }
    // A miss or a refusal is final: the typed address stands in every locale.
  }

  // With no Mapbox address to name it, a typed town is still named in every locale where
  // Mapbox knows it; the street stays as typed.
  let townNamed = false
  const { latitude, longitude } = address
  if (!found && source.city && typeof latitude === 'number' && typeof longitude === 'number') {
    const town = await townLookup({
      city: source.city,
      state: address.region,
      countryCode: address.country,
      point: { latitude, longitude },
    })
    if (town) {
      townNamed = true
      found = townAsNames(town, sourceLocale, source.city)
    }
  }

  const names = localizedNames({ offered, source, found })
  const landed = await updateEventBookkeeping({
    payload,
    id: eventId,
    data: { address: names },
    locale: 'all',
    context: { skipAddressLocalization: true },
    expect: { 'address.mapboxId': { equals: mapboxId } },
  })
  if (!landed) return 'moved'
  if (townNamed) return 'town'
  return found ? 'localized' : 'copied'
}

/**
 * A town's names as `localizedNames` reads Mapbox's, with the typed town kept in the language
 * it was typed in: a manager's spelling there is the one the class shows.
 */
function townAsNames(
  town: Record<string, string>,
  sourceLocale: LocaleCode,
  typed: string,
): Record<string, PlaceNames> {
  const names: Record<string, PlaceNames> = {}
  for (const [language, city] of Object.entries(town)) names[language] = { street: null, city }
  names[baseLanguage(sourceLocale)] = { street: null, city: typed }
  return names
}
