/**
 * `20261201_180000_compose_region_slugs_nfc`: the region rows written before
 * #1274 made every reader of an atlas route compose it.
 *
 * The first case is the defect as an assertion — a decomposed slug seeded
 * underneath `slugField`, which the composed spelling the parser now sends
 * matches nowhere. The second is the migration answering it, run inside
 * `withSchema` so its unqualified table name reaches this suite's schema.
 *
 * The third is why the migration skips rather than composes unconditionally:
 * both spellings are distinct text, so both sit under `regions_slug_idx` today,
 * and an unguarded UPDATE would abort the boot migration on 23505.
 */
import type { MigrateUpArgs } from '@payloadcms/db-postgres'
import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { parseAtlasRoute } from '@/endpoints/atlas/seo/atlasRoute'
import { up } from '@/migrations/20261201_180000_compose_region_slugs_nfc'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

const PREFIX = 'nfc-backfill'
// Written as the decomposed spelling: `a` plus a combining diaeresis.
const LONE_NFD = 'nfc-universität-hall'
const TAKEN_NFD = 'nfc-müller-hall'

const composed = (slug: string) => slug.normalize('NFC')

/** The slug the route parser produces for a path spelled either way. */
const routeSlug = (slug: string) => {
  const target = parseAtlasRoute(`/${slug}`)
  if (target?.kind !== 'region') throw new Error(`not a region route: ${slug}`)
  return target.slug
}

describe('regions: the NFC slug backfill', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let lone: number
  let clash: number

  const slugOf = async (id: number) =>
    await withSchema(payload, async (tx) => {
      const { rows } = await tx.execute(sql`SELECT "slug" FROM "regions" WHERE "id" = ${id}`)
      return (rows as { slug: string }[])[0].slug
    })

  // Seeded raw, underneath the field hook that composes every write since #1274.
  const storeDecomposed = async (id: number, slug: string) =>
    await withSchema(payload, async (tx) => {
      await tx.execute(sql`UPDATE "regions" SET "slug" = ${slug} WHERE "id" = ${id}`)
    })

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup

    lone = await testData.createRegionNode(payload, {
      prefix: PREFIX,
      slug: 'lone',
      level: 'country',
    })
    await storeDecomposed(lone, LONE_NFD)

    // The composed spelling, held by another row, is what the migration must not collide with.
    await testData.createRegionNode(payload, {
      prefix: PREFIX,
      slug: composed(TAKEN_NFD),
      level: 'country',
    })
    clash = await testData.createRegionNode(payload, {
      prefix: PREFIX,
      slug: 'clash',
      level: 'country',
    })
    await storeDecomposed(clash, TAKEN_NFD)
  })

  afterAll(async () => {
    await cleanup()
  })

  it('leaves a decomposed row matching no slug the route parser sends', async () => {
    const found = await payload.find({
      collection: 'regions',
      where: { slug: { equals: routeSlug(LONE_NFD) } },
      overrideAccess: true,
    })
    expect(found.totalDocs).toBe(0)
    expect(await slugOf(lone)).toBe(LONE_NFD)
  })

  it('composes it, so that route resolves to the row', async () => {
    await withSchema(payload, (tx) => up({ db: tx, payload } as unknown as MigrateUpArgs))

    expect(await slugOf(lone)).toBe(composed(LONE_NFD))
    const found = await payload.find({
      collection: 'regions',
      where: { slug: { equals: routeSlug(LONE_NFD) } },
      overrideAccess: true,
    })
    expect(found.docs.map((doc) => doc.id)).toEqual([lone])
  })

  it('leaves a row whose composed spelling another row already holds', async () => {
    expect(await slugOf(clash)).toBe(TAKEN_NFD)
  })
})
