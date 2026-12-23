#!/usr/bin/env node
/**
 * Name every published offline class's street and town in every locale: what
 * `localizeEventAddress` does after a save, run once over the classes that predate it.
 *
 * Lists the classes it would touch and the Mapbox requests that costs. **A dry run unless
 * `--apply` is passed**, and the dry run asks Mapbox nothing. A class that fails is listed and
 * skipped; re-running is safe, and `--from` resumes at an id. `--unnamed` takes only the classes
 * whose town reads the same in every locale: hand-typed addresses, and ids Mapbox missed.
 *
 * Usage: `pnpm tsx scripts/localize-event-addresses.ts [--apply] [--unnamed] [--from 1234]`.
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET, NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN.
 */
import { parseArgs } from 'node:util'

import { createLocalReq } from 'payload'

import { localeLanguages } from '@/lib/locales'
import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { localizeEventAddress } from '../src/jobs/LocalizeEventAddress/LocalizeEventAddress'
import { townNamesNear } from '../src/jobs/LocalizeEventAddress/townNames'
import { lookupAddressNames } from '../src/lib/mapbox/geocoder'
import { isManualMapboxId } from '../src/lib/mapbox/manualLocation'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function main(): Promise<void> {
  loadEnvFiles()
  const flags = parseArgs({
    options: {
      apply: { type: 'boolean' },
      // `--force` beside `--apply`, as `scripts/AGENTS.md` asks of any script
      // that changes state.
      force: { type: 'boolean' },
      from: { type: 'string' },
      unnamed: { type: 'boolean' },
    },
  }).values
  const apply = Boolean(flags.apply || flags.force)
  const from = Number(flags.from ?? 0)
  if (!process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN) {
    console.error('NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN is not set; nothing can be looked up.')
    exitAfterFlush(1)
    return
  }

  const payload = await loadPayloadWithoutSchemaChanges()
  const { docs: all } = await payload.find({
    collection: 'events',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    sort: 'id',
    where: {
      and: [
        { _status: { equals: 'published' } },
        { eventType: { equals: 'offline' } },
        { 'address.mapboxId': { exists: true } },
        { id: { greater_than_equal: from } },
      ],
    },
    locale: 'all',
    select: {
      languages: true,
      address: { mapboxId: true, city: true, region: true, country: true },
    },
  })
  const docs = flags.unnamed ? all.filter((event) => !namedPerLocale(event.address?.city)) : all

  // The union of every class's street languages at one address, which is what `lookup` below
  // asks for once — so this count is what `--apply` spends: one request naming the town in every
  // language, plus one per street language the classes there are offered in. A manual address
  // costs none; its typed street and town are copied into every locale.
  const named: readonly string[] = localeLanguages()
  const languagesByAddress = new Map<string, Set<string>>()
  for (const event of docs) {
    const mapboxId = event.address?.mapboxId
    if (!mapboxId || isManualMapboxId(mapboxId)) continue
    const languages = languagesByAddress.get(mapboxId) ?? new Set<string>()
    for (const language of event.languages ?? []) {
      if (language !== 'en' && named.includes(language)) languages.add(language)
    }
    languagesByAddress.set(mapboxId, languages)
  }
  // A typed town costs up to four lookups by name in its state and one for its names, once per
  // town; a Mapbox address that misses costs the same on top of its own.
  const towns = new Set(docs.map(townKey).filter((key) => key !== null))
  const requests = [...languagesByAddress.values()].reduce((sum, set) => sum + 1 + set.size, 0)
  console.log(
    `${docs.length} published offline classes; ${languagesByAddress.size} distinct Mapbox addresses and ${towns.size} distinct towns; about ${requests} Mapbox requests, plus up to ${towns.size * 5} for towns.`,
  )
  if (!apply) {
    console.log('Dry run: nothing written. Pass --apply to write.')
    exitAfterFlush(0)
    return
  }

  // One lookup per address, asking for every street language any class there
  // shows. `localizedNames` keeps only the languages each class is offered in,
  // so the extra names cost nothing — while a second key per language set
  // would repeat the town request and spend more than the count above.
  const memo = new Map<string, ReturnType<typeof lookupAddressNames>>()
  const lookup: typeof lookupAddressNames = (args) => {
    let answer = memo.get(args.mapboxId)
    if (!answer) {
      answer = lookupAddressNames({
        ...args,
        streetLanguages: [...(languagesByAddress.get(args.mapboxId) ?? args.streetLanguages)],
      })
      memo.set(args.mapboxId, answer)
    }
    return answer
  }

  const townMemo = new Map<string, ReturnType<typeof townNamesNear>>()
  const townLookup: typeof townNamesNear = (args) => {
    const key = [args.city, args.state, args.countryCode].join('|')
    let answer = townMemo.get(key)
    if (!answer) {
      answer = townNamesNear(args)
      townMemo.set(key, answer)
    }
    return answer
  }

  const req = await createLocalReq({}, payload)
  const failures: string[] = []
  const tally: Record<string, number> = {}
  for (const event of docs) {
    try {
      const outcome = await localizeEventAddress({
        req,
        eventId: event.id,
        sourceLocale: 'en',
        copySource: isManualMapboxId(event.address?.mapboxId),
        lookup,
        townLookup,
      })
      tally[outcome] = (tally[outcome] ?? 0) + 1
      console.log(`${event.id}: ${outcome}`)
    } catch (error) {
      failures.push(`${event.id}: ${error instanceof Error ? error.message : String(error)}`)
      console.error(`${event.id}: failed`)
    }
  }

  console.log(JSON.stringify(tally))
  if (failures.length > 0) console.error(`Failed, re-run to retry:\n${failures.join('\n')}`)
  exitAfterFlush(failures.length > 0 ? 1 : 0)
}

/** Whether a locale-keyed town reads differently somewhere: a town the job has named. */
function namedPerLocale(city: unknown): boolean {
  if (!city || typeof city !== 'object') return false
  return new Set(Object.values(city).filter(Boolean)).size > 1
}

/** One typed town, as the town lookup is memoized on it. */
function townKey(event: {
  address?: { city?: unknown; region?: unknown; country?: unknown } | null
}) {
  const city = event.address?.city as Record<string, string | null> | undefined
  const english = city?.en
  if (!english) return null
  return [english, event.address?.region, event.address?.country].join('|')
}

main().catch((error) => {
  console.error(error)
  exitAfterFlush(1)
})
