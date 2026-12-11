#!/usr/bin/env node
/**
 * Name every published offline class's street and town in every locale: what
 * `localizeEventAddress` does after a save, run once over the classes that
 * predate it.
 *
 * Lists the classes it would touch and the Mapbox requests that costs. Classes
 * sharing an address share its lookups, so the count is per distinct address:
 * one request naming the town in every language, plus one per language beyond
 * English the classes there are offered in. A manual address costs none: its
 * typed street and town are copied into every locale.
 *
 * **A dry run unless `--apply` is passed**, and the dry run asks Mapbox
 * nothing. `--apply` writes one class at a time, `--delay` milliseconds apart.
 * A class that fails is listed and skipped; re-running is safe, and `--from`
 * resumes at an id.
 *
 * Usage:
 *   pnpm tsx scripts/localize-event-addresses.ts              # dry run
 *   pnpm tsx scripts/localize-event-addresses.ts --apply
 *   pnpm tsx scripts/localize-event-addresses.ts --apply --from 1234 --delay 250
 *
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET, NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import { createLocalReq } from 'payload'

import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { localizeEventAddress } from '../src/jobs/LocalizeEventAddress/LocalizeEventAddress'
import { lookupAddressNames } from '../src/lib/mapbox/geocoder'
import { isManualMapboxId } from '../src/lib/mapbox/manualLocation'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function main(): Promise<void> {
  loadEnvFiles()
  const flags = parseArgs({
    options: {
      apply: { type: 'boolean' },
      force: { type: 'boolean' },
      from: { type: 'string' },
      delay: { type: 'string' },
    },
  }).values
  const apply = Boolean(flags.apply || flags.force)
  const from = Number(flags.from ?? 0)
  const delay = Number(flags.delay ?? 200)
  if (!process.env.NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN) {
    console.error('NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN is not set; nothing can be looked up.')
    exitAfterFlush(1)
    return
  }

  const payload = await loadPayloadWithoutSchemaChanges()
  const { docs } = await payload.find({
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
    select: { languages: true, address: { mapboxId: true } },
  })

  const languagesByAddress = new Map<string, Set<string>>()
  for (const event of docs) {
    const mapboxId = event.address?.mapboxId
    if (!mapboxId || isManualMapboxId(mapboxId)) continue
    const languages = languagesByAddress.get(mapboxId) ?? new Set<string>()
    for (const language of event.languages ?? []) if (language !== 'en') languages.add(language)
    languagesByAddress.set(mapboxId, languages)
  }
  const requests = [...languagesByAddress.values()].reduce((sum, set) => sum + 1 + set.size, 0)
  console.log(
    `${docs.length} published offline classes; ${languagesByAddress.size} distinct Mapbox addresses; about ${requests} Mapbox requests.`,
  )
  if (!apply) {
    console.log('Dry run: nothing written. Pass --apply to write.')
    exitAfterFlush(0)
    return
  }

  // Keyed on the id and the languages asked, so classes at one address with
  // different languages each get the streets they show.
  const memo = new Map<string, ReturnType<typeof lookupAddressNames>>()
  const lookup: typeof lookupAddressNames = (args) => {
    const key = `${args.mapboxId}|${[...args.streetLanguages].sort().join(',')}`
    let answer = memo.get(key)
    if (!answer) {
      answer = lookupAddressNames(args)
      memo.set(key, answer)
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
      })
      tally[outcome] = (tally[outcome] ?? 0) + 1
      console.log(`${event.id}: ${outcome}`)
    } catch (error) {
      failures.push(`${event.id}: ${error instanceof Error ? error.message : String(error)}`)
      console.error(`${event.id}: failed`)
    }
    await sleep(delay)
  }

  console.log(JSON.stringify(tally))
  if (failures.length > 0) console.error(`Failed, re-run to retry:\n${failures.join('\n')}`)
  exitAfterFlush(failures.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  exitAfterFlush(1)
})
