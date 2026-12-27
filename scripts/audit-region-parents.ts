#!/usr/bin/env node
/**
 * Report regions below country level that have no parent, and what each one costs (#1316).
 *
 * A parentless region, city or venue sits under no country, so it falls outside every manager's
 * owned subtree: nobody but an admin can reach it or the events under it, and the atlas tree
 * never walks to it. `requireParent` refuses a new one, and any write naming `parent` on an old one.
 *
 * **Read-only, always.** Which region each of these belongs under cannot come from the data, so
 * it is a human decision, made in the admin panel. There is no `--force`.
 *
 * Usage: `pnpm tsx scripts/audit-region-parents.ts`.
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET (as for any Payload CLI run).
 */
import { loadEnvFiles } from '@/lib/utilities/loadEnvFiles'

import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'
import { parentlessReport, type RegionParentRow } from './region-parents'

async function main(): Promise<void> {
  loadEnvFiles()
  const payload = await loadPayloadWithoutSchemaChanges()

  const { docs } = await payload.find({
    collection: 'regions',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    select: { label: true, level: true, parent: true },
  })
  const rows = docs as RegionParentRow[]

  const report = parentlessReport(rows)
  // ⚠ **This is the trigger for `requireParent`'s legacy carve-out.** That hook lets a write
  // omitting `parent` through, so an old row stays saveable. Once this prints 0 on production,
  // the field can take `required: true` and the hook can retire.
  if (report.rows.length === 0) {
    console.log(`All ${report.total} regions below country level have a parent. Nothing to fix.`)
    return
  }

  // One query for the whole set: a count per region would cost a round trip each.
  const { docs: eventDocs } = await payload.find({
    collection: 'events',
    where: { region: { in: report.rows.map((row) => row.id) } },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    select: { region: true },
    trash: true,
  })

  console.log(`${report.rows.length} of ${report.total} regions have no parent:\n`)
  for (const row of report.rows) {
    console.log(
      `  regions#${row.id}  level=${row.level ?? '?'}  label=${JSON.stringify(row.label ?? '')}`,
    )
  }
  console.log(
    `\n${eventDocs.length} event(s) sit directly under them, reachable by no manager but an admin.`,
  )
  console.log('Fix: open each region above in the admin panel and choose its Parent.')
}

// ⚠ `exitAfterFlush` only from here: it is asynchronous, so a call inside
// `main` would schedule the exit and carry on running.
main().then(
  () => exitAfterFlush(0),
  (error) => {
    console.error(error)
    exitAfterFlush(1)
  },
)
