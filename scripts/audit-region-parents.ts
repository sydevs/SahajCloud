#!/usr/bin/env node
/**
 * Report regions below country level that have no parent, and what each one
 * costs (#1316).
 *
 * A parentless region, city or venue sits under no country, so it falls
 * outside every manager's owned subtree above it: nobody but an admin can
 * reach it or the events filed under it, and the atlas tree never walks to it.
 * `requireParent` refuses a new one, and refuses any write that names `parent`
 * on an old one — so the way out is to open each row below and pick a parent.
 *
 * **Read-only, always.** There is no `--force`. Which region each of these
 * belongs under cannot come from the data, so it is a human decision, made in
 * the admin panel.
 *
 * ⚠ **This is the trigger for `requireParent`'s legacy carve-out.** That hook
 * lets a write omitting `parent` through, so an old row stays saveable. Once
 * this script reports 0 on production, that carve-out can be replaced by
 * `required: true` on the field and the hook retired.
 *
 * Usage:
 *   pnpm tsx scripts/audit-region-parents.ts
 *
 * Env vars required: DATABASE_URL, PAYLOAD_SECRET (as for any Payload CLI run).
 */
import type { Payload } from 'payload'

import dotenv from 'dotenv'

import {
  parentlessReport,
  type RegionParentRow,
} from '../src/collections/Regions/parentlessRegions'
import { exitAfterFlush, loadPayloadWithoutSchemaChanges } from './lib/payloadBoot'

async function loadPayload(): Promise<Payload> {
  dotenv.config({ path: ['.env.local', '.env'] })
  return loadPayloadWithoutSchemaChanges()
}

async function main(): Promise<void> {
  const payload = await loadPayload()

  const { docs } = await payload.find({
    collection: 'regions',
    depth: 0,
    pagination: false,
    overrideAccess: true,
    select: { name: true, slug: true, level: true, parent: true },
  })
  const rows = docs as RegionParentRow[]

  // One `events` query covers the whole set, tallied in memory: a count per
  // region would cost a round trip each.
  const report = parentlessReport(rows)
  if (report.rows.length === 0) {
    console.log(`All ${report.total} regions below country level have a parent. Nothing to fix.`)
    return
  }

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
      `  regions#${row.id}  level=${row.level ?? '?'}  name=${JSON.stringify(row.name ?? '')}`,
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
