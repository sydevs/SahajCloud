import type { PayloadRequest, TaskConfig } from 'payload'

import { updateEventWithoutPublishing } from '@/lib/events/updateEventWithoutPublishing'
import { ExpectedJobFailure } from '@/lib/jobs/expectedFailure'
import { isValidLocale, localeLanguages, type LocaleCode, type LocalizedText } from '@/lib/locales'
import { geocodeLocation, lookupAddressNames, type PlaceNames } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import type { Event } from '@/payload-types'

import { localizedNames } from './localizedNames'

/**
 * Name an offline class's street and town in every locale (`localizedNames`).
 *
 * Queued by `queueAddressLocalization` and run by the backfill script. The stored `mapboxId` is
 * looked up; a hand-typed street is copied from `sourceLocale`, and its town named from Mapbox's
 * town of that name, as is an address Mapbox no longer answers for.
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
}): Promise<'localized' | 'copied' | 'skipped' | 'moved'> {
  const { req, eventId, sourceLocale, copySource = false, lookup = lookupAddressNames } = args
  const payload = req.payload

  const event = (await payload.findByID({
    collection: 'events',
    id: eventId,
    locale: 'all',
    depth: 0,
    // Only what is read below: an unselected field skips its afterRead, `webPath` among them.
    select: { _status: true, eventType: true, languages: true, address: true },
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
    // A miss or a refusal is final for the address: it stands as typed, its town named below.
  }

  found ??= await typedTownNames(req, source.city, address)

  const names = localizedNames({ offered, source, found })
  const landed = await updateEventWithoutPublishing({
    payload,
    id: eventId,
    data: { address: names },
    locale: 'all',
    context: { skipAddressLocalization: true },
    expect: { 'address.mapboxId': { equals: mapboxId } },
  })
  if (!landed) return 'moved'
  return found ? 'localized' : 'copied'
}

/**
 * A typed town's names, as Mapbox names a town of that name in its state, in every locale, as a
 * region is. A namesake there is spelled the same in every script, so the pin is not consulted.
 * Memoized, since the backfill's classes share towns.
 */
async function typedTownNames(
  req: PayloadRequest,
  town: string | null,
  address: Pick<NonNullable<Event['address']>, 'country' | 'region'>,
): Promise<Record<string, PlaceNames> | undefined> {
  const countryCode = address.country
  if (!town || !countryCode) return undefined
  const answer = await memoizeOnRequest(
    req,
    `town:${town}|${address.region ?? ''}|${countryCode}`,
    async () => {
      const answer = await geocodeLocation({
        kind: 'place',
        city: town,
        region: address.region,
        countryCode,
      })
      // Thrown inside the memo, which evicts a failed load, so the next class asks again.
      if (answer.status === 'unavailable') throw new Error(`Mapbox did not answer for ${town}.`)
      return answer
    },
  )
  if (answer.status !== 'found') return undefined
  return Object.fromEntries(
    Object.entries(answer.location.names).map(([language, city]) => [
      language,
      { street: null, city },
    ]),
  )
}
