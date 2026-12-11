#!/usr/bin/env node
/**
 * Re-save every published class once its copy moved into translation rows:
 *
 * - **drops a stored auto-title.** The auto-fill used to store "Evening
 *   Meditation at …" as the title; now a class with no title of its own reads
 *   the auto-title in each reader's language, so a stored English one would
 *   show to every reader in English. Recognised as the listing-quality tier
 *   recognises it (`isAutoFilledTitle`, #611), in the row's own language.
 * - **restamps `label`** (the English title, else the English auto-title) and
 *   the listing-quality count, which every save computes.
 *
 * Also lists every class offered in more than one language, with the language
 * its copy was filed under, for a person to check: the migration filed it under
 * the first listed language (English for Kannada and English).
 *
 * **A dry run unless `--apply` is passed.** A class whose latest version is a
 * draft is left alone and listed: writing it would bury the draft.
 *
 * Usage:
 *   pnpm tsx scripts/clean-event-auto-titles.ts            # dry run
 *   pnpm tsx scripts/clean-event-auto-titles.ts --apply
 *
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import { createLocalReq } from 'payload'

import { updateEventBookkeeping } from '@/lib/events/updateEventWithoutValidation'
import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { isAutoFilledTitle } from '../src/lib/eventQuality'
import { resolveTitleTemplates } from '../src/lib/eventTitle/autoTitle'
import { localeForLanguage } from '../src/lib/locales'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function main(): Promise<void> {
  loadEnvFiles()
  const flags = parseArgs({
    options: { apply: { type: 'boolean' }, delay: { type: 'string' } },
  }).values
  const apply = Boolean(flags.apply)
  const delay = Number(flags.delay ?? 100)

  const payload = await loadPayloadWithoutSchemaChanges()
  const req = await createLocalReq({}, payload)
  const { docs } = await payload.find({
    collection: 'events',
    depth: 0,
    draft: true,
    pagination: false,
    overrideAccess: true,
    sort: 'id',
    select: {
      _status: true,
      label: true,
      languages: true,
      titleTranslations: true,
      region: true,
      schedule: { firstDate: true, firstDate_tz: true },
      address: { street: true, city: true, venueNameTranslations: true },
    },
  })

  const drafts: number[] = []
  const bilingual: string[] = []
  const plans: { id: number; drop: string[] }[] = []
  for (const event of docs) {
    const languages = event.languages ?? []
    const rows = event.titleTranslations ?? []
    if (languages.length > 1) {
      bilingual.push(
        `${event.id} [${languages.join(', ')}] filed as ${rows.map((row) => row.language).join(', ') || '—'}: ${event.label ?? ''}`,
      )
    }
    if (event._status === 'draft') {
      drafts.push(event.id)
      continue
    }
    const drop: string[] = []
    for (const row of rows) {
      if (!row.value) continue
      const templates = await resolveTitleTemplates(req, localeForLanguage(row.language))
      if (isAutoFilledTitle(row.value, event as never, templates)) drop.push(row.language)
    }
    plans.push({ id: event.id, drop })
  }

  const dropping = plans.filter((plan) => plan.drop.length)
  for (const plan of dropping)
    console.log(`${plan.id}: drop the stored auto-title in ${plan.drop.join(', ')}`)
  console.log(`\nOffered in more than one language (${bilingual.length}):\n${bilingual.join('\n')}`)
  console.log(
    `\nLatest version a draft, label restamped only (${drafts.length}): ${drafts.join(', ')}`,
  )
  console.log(
    `\n${plans.length} published classes to re-save; ${dropping.length} drop a stored auto-title.`,
  )
  if (!apply) {
    console.log('Dry run: nothing written. Pass --apply to write.')
    exitAfterFlush(0)
    return
  }

  const failures: string[] = []
  for (const plan of plans) {
    try {
      const event = docs.find((doc) => doc.id === plan.id)
      const data = plan.drop.length
        ? {
            titleTranslations: (event?.titleTranslations ?? []).filter(
              (row) => !plan.drop.includes(row.language),
            ),
          }
        : {}
      await payload.update({
        collection: 'events',
        id: plan.id,
        data,
        depth: 0,
        overrideAccess: true,
        context: { skipVerifyHook: true, skipAddressLocalization: true },
      })
    } catch (error) {
      failures.push(`${plan.id}: ${error instanceof Error ? error.message : String(error)}`)
    }
    await sleep(delay)
  }

  for (const id of drafts) {
    try {
      await updateEventBookkeeping({
        payload,
        id,
        data: {},
        req,
        context: { skipAddressLocalization: true },
      })
    } catch (error) {
      failures.push(`${id}: ${error instanceof Error ? error.message : String(error)}`)
    }
    await sleep(delay)
  }

  if (failures.length > 0) console.error(`Failed, re-run to retry:\n${failures.join('\n')}`)
  else console.log('Done.')
  exitAfterFlush(failures.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  exitAfterFlush(1)
})
