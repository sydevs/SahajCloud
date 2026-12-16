import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { runVerifyEmbeds } from '@/jobs/VerifyEmbeds/VerifyEmbeds'
import { countingPages } from '@/lib/clients/mapPages'
import type { RoutingProbeResult, VerificationResult } from '@/lib/clients/verification'
import { persistMapPage } from '@/lib/embedVerification/persistMapPage'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

/**
 * The VerifyEmbeds pass over a service's pages in other languages (sydevs/SahajAtlasWeb#667),
 * now that every page's record sits in one column (#1396): what reaches `canonical.pages`,
 * which keys a pass prunes, and that a Check on the atlas address and the same run's other
 * languages both keep their result. The fold's matrix is in `tests/unit/map-pages.spec.ts`.
 */
describe('the nightly pass over a service’s map pages', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let managerId: number

  const DOMAIN = 'sahajayoga.fr'
  const FR = `https://${DOMAIN}/fr/carte`
  const EN = `https://${DOMAIN}/en/map`
  const NOW = new Date('2026-12-10T00:00:00.000Z')

  const report = (locale: string, home: null | string) => ({
    mode: 'inline',
    topLevel: true,
    urlWritable: true,
    paramPersisted: true,
    routing: 'path',
    locale,
    base: '/x',
    home,
    lastSeen: '2026-12-09T00:00:00.000Z',
  })

  const req = () => ({ payload, context: {}, headers: new Headers() }) as unknown as PayloadRequest

  /** A service whose atlas address is the French page, with an English page reported beside it. */
  const createService = (
    label: string,
    embedMetadata: Record<string, unknown>,
    nominatedPages?: Record<string, unknown>,
  ) =>
    testData.createClient(payload, managerId, {
      label,
      site: { domain: DOMAIN, page: '/fr/carte' },
      language: 'fr',
      embedMetadata,
      ...(nominatedPages ? { nominatedPages } : {}),
    } as never)

  const verifiedAt = (mount: string, locale: string): VerificationResult => ({
    status: 'verified',
    embed: {
      domain: DOMAIN,
      mount,
      widgetVersion: 3,
      at: NOW.toISOString(),
      locale,
      base: mount,
      home: null,
    },
  })

  const probe = async (): Promise<RoutingProbeResult> => ({ status: 'positive' })

  const pagesOf = async (id: number) =>
    (await payload.findByID({ collection: 'clients', id, depth: 0, overrideAccess: true }))
      .canonical?.pages

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    managerId = (await testData.createManager(payload, { email: 'language-pages@example.com' })).id
  })

  afterAll(async () => {
    await cleanup()
  })

  it('stores the atlas address and every other page in one column, from the marker', async () => {
    // The report claims a home view; only what the marker attests is stored.
    const client = await createService('French Atlas', {
      [FR]: report('fr', null),
      [EN]: report('en', '/reported'),
    })

    const rendered: string[] = []
    await runVerifyEmbeds({
      payload,
      req: req(),
      now: NOW,
      deps: {
        verify: async (key: string) => {
          rendered.push(key)
          return verifiedAt(key === FR ? '/fr/carte' : '/en/map', key === FR ? 'fr' : 'en')
        },
        probe,
      },
    })

    // The atlas address first, then the pages the reports name.
    expect(rendered).toEqual([FR, EN])
    const pages = await pagesOf(client.id)
    expect(Object.keys(pages ?? {}).sort()).toEqual([EN, FR])
    expect(pages?.[EN]).toMatchObject({
      verified: { mount: '/en/map', locale: 'en', base: '/en/map', home: null },
      failureCount: 0,
      routingProbe: { verdict: 'path', failedAttempts: 0 },
    })
    // Every page climbs the same ladder, so each keeps its own attempt log.
    expect(pages?.[EN]?.attempts).toEqual([{ at: NOW.toISOString(), status: 'verified' }])
  })

  it('keeps a Check on the atlas address that lands while another language is rendering', async () => {
    // The merged column's own race: a whole-column write would make these two
    // discard each other, where each owns one key and neither touches the other.
    const client = await createService('Raced Atlas', {
      [FR]: report('fr', null),
      [EN]: report('en', null),
    })
    const pressedAt = '2026-12-10T00:05:00.000Z'

    await runVerifyEmbeds({
      payload,
      req: req(),
      now: NOW,
      deps: {
        verify: async (key: string) => {
          if (key === EN) {
            // A manager presses Check on the atlas address while this render runs, folding
            // from the record the run has just written there.
            const current = (await pagesOf(client.id))?.[FR] ?? null
            await persistMapPage({
              req: req(),
              clientId: client.id,
              key: FR,
              expect: current,
              record: {
                ...current,
                verified: current?.verified ?? null,
                failureCount: current?.failureCount ?? 0,
                attempts: [{ at: pressedAt, status: 'inconclusive', reason: 'quota' }],
              },
              disable: false,
            })
          }
          return verifiedAt(key === FR ? '/fr/carte' : '/en/map', key === FR ? 'fr' : 'en')
        },
        probe,
      },
    })

    const pages = await pagesOf(client.id)
    // The press wrote the atlas address after the run read it, so the press stands…
    expect(pages?.[FR]?.attempts).toEqual([
      { at: pressedAt, status: 'inconclusive', reason: 'quota' },
    ])
    // …and the run's own verdict on the English page stands beside it.
    expect(pages?.[EN]?.verified).toMatchObject({ mount: '/en/map' })
  })

  it('prunes a page the site stopped reporting, and never the atlas address', async () => {
    const stale = `https://${DOMAIN}/de/karte`
    const client = await createService('Pruning Atlas', { [FR]: report('fr', null) })
    await persistMapPage({
      req: req(),
      clientId: client.id,
      key: stale,
      expect: null,
      record: { verified: null, failureCount: 1, attempts: [] },
      disable: false,
    })

    await runVerifyEmbeds({
      payload,
      req: req(),
      now: NOW,
      deps: { verify: async () => verifiedAt('/fr/carte', 'fr'), probe },
    })

    expect(Object.keys((await pagesOf(client.id)) ?? {})).toEqual([FR])
  })

  it('checks a page the site only named, and only then does it count', async () => {
    // The producer's whole promise: naming a page gets it loaded, and nothing else.
    // Before the pass it is listed and counts for nobody; after it, it counts exactly
    // as a reported page does.
    const NL = `https://${DOMAIN}/nl/kaart`
    const client = await createService(
      'Named Atlas',
      { [FR]: report('fr', null) },
      {
        [NL]: { locale: 'nl', lastSeen: '2026-12-09T00:00:00.000Z' },
      },
    )

    const before = await payload.findByID({
      collection: 'clients',
      id: client.id,
      depth: 0,
      overrideAccess: true,
    })
    expect(countingPages(before).get('nl')).toBeUndefined()

    const rendered: string[] = []
    await runVerifyEmbeds({
      payload,
      req: req(),
      now: NOW,
      deps: {
        verify: async (key: string) => {
          rendered.push(key)
          return verifiedAt(key === FR ? '/fr/carte' : '/nl/kaart', key === FR ? 'fr' : 'nl')
        },
        probe,
      },
    })

    // The named page was loaded, after the atlas address.
    expect(rendered).toEqual([FR, NL])
    const pages = await pagesOf(client.id)
    expect(pages?.[NL]).toMatchObject({
      verified: { mount: '/nl/kaart', locale: 'nl' },
      failureCount: 0,
    })

    const after = await payload.findByID({
      collection: 'clients',
      id: client.id,
      depth: 0,
      overrideAccess: true,
    })
    expect(countingPages(after).get('nl')).toMatchObject({ mount: '/nl/kaart', health: 'live' })
  })
})
