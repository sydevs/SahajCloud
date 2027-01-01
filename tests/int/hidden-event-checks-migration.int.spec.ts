import type { MigrateUpArgs } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { up } from '@/migrations/20270101_120000_clear_hidden_event_checks'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

const DUE = '2027-02-11T00:00:00.000Z'

/**
 * `20270101_120000_clear_hidden_event_checks`, over rows seeded underneath the save hook that
 * clears a hidden class's next check. `ExpireEvents` chases whatever is due, so a row this missed
 * would email a manager about a class nobody can see.
 */
describe('events: clearing the next check of hidden classes', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    ;({ payload, cleanup } = await createTestEnvironment())
  })

  afterAll(async () => {
    await cleanup()
  })

  const seed = async (title: string, status: 'draft' | 'published', stage: string) => {
    const { id } = await testData.createEvent(payload, { title, _status: status } as never)
    await withSchema(payload, async (tx) => {
      await tx.execute(sql`
        UPDATE "events" SET "next_check_at" = ${DUE}, "verification_stage" = ${stage}
        WHERE "id" = ${id}`)
      await tx.execute(sql`
        UPDATE "_events_v" SET "version_next_check_at" = ${DUE}, "version_verification_stage" = ${stage}
        WHERE "parent_id" = ${id} AND "latest" IS TRUE`)
    })
    return id
  }

  const checksOf = async (id: number) => {
    const main = await payload.findByID({ collection: 'events', id, depth: 0 })
    const { docs } = await payload.findVersions({
      collection: 'events',
      where: { and: [{ parent: { equals: id } }, { latest: { equals: true } }] },
      depth: 0,
    })
    return [main.nextCheckAt ?? null, docs[0].version.nextCheckAt ?? null]
  }

  it('clears a hidden class on a reminder stage, its latest version too, and no other', async () => {
    const hidden = await seed('Hidden Class', 'draft', 'escalated')
    const listed = await seed('Listed Class', 'published', 'verified')
    // Hidden by the ladder itself: its date is what trashes it.
    const expired = await seed('Expired Class', 'draft', 'expired')

    await withSchema(payload, async (tx) => {
      await up({ db: tx } as unknown as MigrateUpArgs)
    })

    expect(await checksOf(hidden)).toEqual([null, null])
    expect(await checksOf(listed)).toEqual([DUE, DUE])
    expect(await checksOf(expired)).toEqual([DUE, DUE])
  })
})
