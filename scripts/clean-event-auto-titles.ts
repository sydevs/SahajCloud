#!/usr/bin/env node
/**
 * Re-save every published class once its copy moved into translation rows: it drops a stored
 * auto-title, and restamps `label` (the English title, else the English auto-title) and the
 * listing-quality count, which every save computes.
 *
 * The auto-fill used to store "Evening Meditation at …" as the title; a class with no title of
 * its own now reads the auto-title in each reader's language, so a stored English one would show
 * to every reader in English (#611).
 *
 * Usage: `pnpm tsx scripts/clean-event-auto-titles.ts [--apply]`, a dry run without `--apply`.
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET.
 */
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'

import { createLocalReq } from 'payload'

import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'
import { isAutoFilledTitle } from '../src/lib/eventQuality'
import { resolveTitleTemplates } from '../src/lib/eventTitle/autoTitle'
import { localeForLanguage } from '../src/lib/locales'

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
    // A person checks these: the migration filed a multi-language class's copy under the first
    // listed language (English for Kannada and English).
    if (languages.length > 1) {
      bilingual.push(
        `${event.id} [${languages.join(', ')}] filed as ${rows.map((row) => row.language).join(', ') || '—'}: ${event.label ?? ''}`,
      )
    }
    // Writing a class whose latest version is a draft would bury the draft, so list it instead.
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
  console.log(`\nLeft alone, latest version a draft (${drafts.length}): ${drafts.join(', ')}`)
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
      // eslint-disable-next-line no-restricted-syntax -- it re-saves editor content, so it must validate, and the loop above leaves a class whose latest version is a draft alone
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

  if (failures.length > 0) console.error(`Failed, re-run to retry:\n${failures.join('\n')}`)
  else console.log('Done.')
  exitAfterFlush(failures.length > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  exitAfterFlush(1)
})
