import type { Payload } from 'payload'

import { sql } from '@payloadcms/db-postgres'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { mapPages } from '@/lib/clients/mapPages'
import { mergeMapPageStorage } from '@/lib/migrations/mapPageStorage'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'
import { withSchema } from '../utils/withSchema'

/**
 * The move from split map-page storage to one record per page (#1396).
 *
 * ⚠ **The migration's own `up` cannot run here**: the lane builds its schema with Drizzle push,
 * which never created `canonical_verification`, so the column it reads is already gone. The pure
 * fold is what the migration loops, so this seeds a service through the fold and then asserts
 * `mapPages` reads back the list the split storage described.
 */
describe('merging a service’s split map-page storage', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let managerId: number

  const DOMAIN = 'sahajayoga.ca'
  const PAGE = '/classes'

  /** A service's state as the two columns held it before the merge. */
  const LEGACY = {
    domain: DOMAIN,
    page: PAGE,
    verification: {
      verified: {
        domain: DOMAIN,
        mount: PAGE,
        widgetVersion: 3,
        at: '2026-11-01T00:00:00.000Z',
        base: PAGE,
        home: null,
      },
      failureCount: 0,
      attempts: [{ at: '2026-11-01T00:00:00.000Z', status: 'verified' as const }],
      routingProbe: {
        at: '2026-11-01T00:00:00.000Z',
        verdict: 'path' as const,
        failedAttempts: 0,
      },
      seo: {
        at: '2026-11-01T00:00:00.000Z',
        results: [{ route: '/', check: 'title' as const, status: 'pass' as const }],
      },
    },
    pages: {
      [`https://${DOMAIN}/fr/cours`]: {
        locale: 'fr',
        routing: 'path' as const,
        base: '/fr/cours',
        home: null,
        verifiedAt: '2026-11-02T00:00:00.000Z',
        checkedAt: '2026-11-02T00:00:00.000Z',
        failureCount: 0,
      },
      [`https://${DOMAIN}/es/clases`]: {
        locale: 'es',
        routing: 'query' as const,
        base: '/es/clases',
        home: null,
        verifiedAt: null,
        checkedAt: '2026-11-03T00:00:00.000Z',
        failureCount: 3,
      },
    },
  }

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    managerId = (await testData.createManager(payload, { email: 'map-page-migration@example.com' }))
      .id
  })

  afterAll(async () => {
    await cleanup()
  })

  it('reads back the same map pages the split storage described', async () => {
    const client = await testData.createClient(payload, managerId, {
      label: 'Migrated Atlas',
      site: { domain: DOMAIN, page: PAGE },
      language: 'en',
    } as never)

    // The migration's one write, against this lane's own schema.
    const merged = mergeMapPageStorage(LEGACY)
    await withSchema(payload, (tx) =>
      tx.execute(sql`
        UPDATE clients SET canonical_pages = ${JSON.stringify(merged)}::jsonb WHERE id = ${client.id}
      `),
    )

    const row = await payload.findByID({
      collection: 'clients',
      id: client.id,
      depth: 0,
      overrideAccess: true,
    })
    const pages = mapPages(row).map(({ mount, locale, setup, routing, health, verifiedAt }) => ({
      mount,
      locale,
      setup,
      routing,
      health,
      verifiedAt,
    }))

    // The atlas address keeps its ownership, its verdict and its ladder; the French page still
    // counts; the Spanish one still does not.
    expect(pages).toEqual([
      {
        mount: PAGE,
        locale: 'en',
        setup: true,
        routing: 'path',
        health: 'live',
        verifiedAt: '2026-11-01T00:00:00.000Z',
      },
      {
        mount: '/fr/cours',
        locale: 'fr',
        setup: false,
        routing: 'path',
        health: 'live',
        verifiedAt: '2026-11-02T00:00:00.000Z',
      },
      {
        mount: '/es/clases',
        locale: 'es',
        setup: false,
        routing: 'query',
        health: 'stopped',
        verifiedAt: null,
      },
    ])

    // The search results and the probe ride along on the atlas address's own record.
    const stored = row.canonical?.pages?.[`https://${DOMAIN}${PAGE}`]
    expect(stored?.seo?.results).toEqual([{ route: '/', check: 'title', status: 'pass' }])
    expect(stored?.attempts).toEqual([{ at: '2026-11-01T00:00:00.000Z', status: 'verified' }])
  })

  it('leaves a service with no address nothing to file the old record under', () => {
    expect(mergeMapPageStorage({ ...LEGACY, page: null, pages: null })).toBeNull()
  })
})
