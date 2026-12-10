import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { verifyLanguagePages } from '@/jobs/VerifyEmbeds/languagePageRun'
import type { RoutingProbeResult, VerificationResult } from '@/lib/clients/verification'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

/**
 * The VerifyEmbeds pass over a service's pages in other languages (sydevs/SahajAtlasWeb#667):
 * what reaches `canonical.pages` through its raw write, from the marker and never the report.
 * The fold's matrix is in `tests/unit/language-pages.spec.ts`.
 */
describe('verifyLanguagePages', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let managerId: number

  const DOMAIN = 'sahajayoga.fr'
  const FR = `https://${DOMAIN}/fr/carte`
  const EN = `https://${DOMAIN}/en/map`
  const NOW = new Date('2026-12-10T00:00:00.000Z')

  const report = (language: string, home: string | null) => ({
    mode: 'inline',
    topLevel: true,
    urlWritable: true,
    paramPersisted: true,
    routing: 'path',
    language,
    base: '/x',
    home,
    lastSeen: '2026-12-09T00:00:00.000Z',
  })

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    managerId = (await testData.createManager(payload, { email: 'language-pages@example.com' })).id
  })

  afterAll(async () => {
    await cleanup()
  })

  it('stores what each page attests, skipping the primary page, and reads back on the row', async () => {
    const client = await testData.createClient(payload, managerId, {
      label: 'French Atlas',
      site: { domain: DOMAIN, page: '/fr/carte' },
      language: 'fr',
      // The report claims a home view; only the marker's is stored.
      embedMetadata: { [FR]: report('fr', null), [EN]: report('en', '/reported') },
    } as never)
    const req = { payload, context: {}, headers: new Headers() } as unknown as PayloadRequest
    const rendered: string[] = []
    const verify = async (key: string): Promise<VerificationResult> => {
      rendered.push(key)
      return {
        status: 'verified',
        embed: {
          domain: DOMAIN,
          mount: '/en/map',
          widgetVersion: 3,
          at: NOW.toISOString(),
          locale: 'en',
          base: '/en/map',
          home: null,
        },
      }
    }
    const probe = async (): Promise<RoutingProbeResult> => ({ status: 'positive' })

    const row = await payload.findByID({
      collection: 'clients',
      id: client.id,
      overrideAccess: true,
    })
    await verifyLanguagePages({ req, client: row, now: NOW, verify, probe })

    expect(rendered).toEqual([EN])
    const stored = await payload.findByID({
      collection: 'clients',
      id: client.id,
      overrideAccess: true,
    })
    expect(stored.canonical?.pages).toEqual({
      [EN]: {
        language: 'en',
        routing: 'path',
        base: '/en/map',
        home: null,
        verifiedAt: NOW.toISOString(),
        checkedAt: NOW.toISOString(),
        failureCount: 0,
      },
    })
  })
})
