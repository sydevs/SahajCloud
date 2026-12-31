import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { atlasSeo } from '@/endpoints/atlas/seo'
import { atlasSitemap } from '@/endpoints/atlas/sitemap'
import type { AtlasSeoResponse, AtlasSitemapResponse } from '@/endpoints/responseTypes'
import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { withActor } from '@/lib/stateMachine/actor'
import type { Event } from '@/payload-types'

import { createData, testData, type FixtureOverrides } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

/**
 * `GET /api/atlas/sitemap` (#650) — the half that needs a database: resolving
 * ownership to a set of regions, listing each place in the languages its classes
 * are offered in, and proving every `loc` is the *same string* `GET /api/atlas/seo`
 * answers with. The pure rules are in `tests/unit/atlas-sitemap.spec.ts`.
 */

type TestUser = {
  id: number | string
  collection: string
  enabled?: boolean
  roles?: string[]
} | null

type SitemapBody = AtlasSitemapResponse & { errors?: { message: string }[] }
type SeoBody = AtlasSeoResponse & { errors?: { message: string }[] }

// Annotated rather than `as const`: the latter freezes `weekdays` into a
// readonly tuple, which the mutable schema field will not accept.
const SCHEDULE: NonNullable<FixtureOverrides<Event>['schedule']> = {
  firstDate: '2026-01-06T10:00:00.000Z',
  firstDate_tz: 'Europe/London',
  recurrenceType: 'WEEKLY',
  interval: 1,
  weekdays: ['MO'],
}

const NL_DOMAIN = 'sahajayoga.nl'
const NL_MOUNT = '/find-a-class'
const UTRECHT_DOMAIN = 'sahajayogautrecht.nl'
const UTRECHT_MOUNT = '/lessen/'
/** The routes of the regions those two clients own themselves. */
const NL_HOME = '/netherlands'
const UTRECHT_HOME = '/netherlands/utrecht'

describe('atlasSitemap endpoint', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let managerId: number

  let nlClient: TestUser
  let utrechtClient: TestUser
  let unownedClient: TestUser

  const region: Record<string, number> = {}
  const event: Record<string, number> = {}

  /**
   * `locale` is spelled as `createPayloadRequest` leaves a `?locale=`: verbatim on
   * `searchParams`, resolved on `req.locale`. That derivation is pinned through the
   * REST pipeline in `region-canonical-url.int.spec.ts`.
   */
  const mockReq = (user: TestUser, query: Record<string, unknown> = {}, locale?: string) =>
    ({
      payload,
      query: locale === undefined ? query : { ...query, locale },
      headers: new Headers(),
      routeParams: {},
      context: {},
      user,
      ...(locale === undefined ? {} : { searchParams: new URLSearchParams({ locale }), locale }),
    }) as unknown as PayloadRequest

  async function callSitemap(
    user: TestUser,
    query: Record<string, unknown> = {},
    locale?: string,
  ): Promise<{ status: number; headers: Headers; body: SitemapBody }> {
    const response = (await atlasSitemap.handler(mockReq(user, query, locale))) as Response
    return { status: response.status, headers: response.headers, body: await response.json() }
  }

  async function callSeo(route: string, user: TestUser, locale?: string): Promise<SeoBody> {
    const query = { route, ...(locale && { locale }) }
    const response = (await atlasSeo.handler(mockReq(user, query))) as Response
    return response.json() as Promise<SeoBody>
  }

  const createRegion = (args: {
    name: string
    slug: string
    level: string
    parent?: number
  }): Promise<number> =>
    payload
      .create({
        collection: 'regions',
        overrideAccess: true,
        data: {
          label: args.name,
          slug: args.slug,
          level: args.level,
          mapboxId: `sitemap-${args.slug}`,
          ...(args.parent ? { parent: args.parent } : {}),
        } as never,
      })
      .then((doc) => doc.id)

  // Several events share a region and SCHEDULE, so each gets its own street —
  // the part of the duplicate-class key left to tell them apart.
  let streetNo = 0
  const createEvent = (overrides: FixtureOverrides<Event>): Promise<number> =>
    payload
      .create({
        collection: 'events',
        overrideAccess: true,
        data: createData<'events'>({
          languages: ['en'],
          registrationMode: 'sahaj-atlas',
          manager: managerId,
          schedule: SCHEDULE,
          eventType: 'offline',
          address: {
            street: `${(streetNo += 1)} Test St`,
            city: 'Amsterdam',
            country: 'NL',
            latitude: 52.37,
            longitude: 4.89,
          },
          _status: 'published',
          ...overrides,
        }),
      })
      .then((doc) => doc.id)

  /**
   * A canonical-owning client. The host/mount/routing a canonical is built
   * from live on the atlas address's record in `systemMeta.pages` — job-written
   * from what the CMS observed on the live page — so both halves have to be set
   * for a client to own anything (#633's trust boundary, consumed by #640).
   */
  const createOwner = async (args: {
    name: string
    regionId: number
    domain: string
    mount: string
    routing: 'path' | 'query'
  }): Promise<TestUser> => {
    const doc = await testData.createClient(payload, managerId, {
      label: args.name,
      roles: ['sahaj-atlas-client'],
      region: args.regionId,
      site: { domain: args.domain, page: args.mount },
      canonical: { owned: true },
      systemMeta: {
        pages: { [`https://${args.domain}${args.mount}`]: testData.mapPageRecord(args) },
      },
      enabled: true,
    } as never)
    return {
      id: doc.id,
      collection: 'clients',
      enabled: true,
      roles: ['sahaj-atlas-client'],
    }
  }

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup

    const manager = await testData.createManager(payload, {
      name: 'Sitemap Manager',
      email: 'sitemap-manager@example.com',
    })
    managerId = manager.id

    region.netherlands = await createRegion({
      name: 'Netherlands',
      slug: 'netherlands',
      level: 'country',
    })
    region.amsterdam = await createRegion({
      name: 'Amsterdam',
      slug: 'amsterdam',
      level: 'city',
      parent: region.netherlands,
    })
    region.hall = await createRegion({
      name: 'Community Hall',
      slug: 'community-hall',
      level: 'venue',
      parent: region.amsterdam,
    })
    // Carved out of the NL client's country by a nearer client, so the
    // nearest-ancestor rule is proved in this direction too: a country-level
    // client must not publish a city another client owns.
    region.utrecht = await createRegion({
      name: 'Utrecht',
      slug: 'utrecht',
      level: 'city',
      parent: region.netherlands,
    })
    // Owned, and empty — no class at it or beneath it, ever. Deliberately
    // left out. See the case that pins it.
    region.groningen = await createRegion({
      name: 'Groningen',
      slug: 'groningen',
      level: 'city',
      parent: region.netherlands,
    })
    // Unowned, so it falls back to the We Meditate surface: an unowned subtree
    // belongs to nobody's sitemap rather than defaulting into the caller's.
    region.france = await createRegion({ name: 'France', slug: 'france', level: 'country' })
    region.lyon = await createRegion({
      name: 'Lyon',
      slug: 'lyon',
      level: 'city',
      parent: region.france,
    })

    // The two owners route differently, so the byte-identity assertions cover both
    // URL shapes rather than whichever one the builder is simplest at.
    nlClient = await createOwner({
      name: 'NL Atlas Client',
      regionId: region.netherlands,
      domain: NL_DOMAIN,
      mount: NL_MOUNT,
      routing: 'path',
    })
    utrechtClient = await createOwner({
      name: 'Utrecht Atlas Client',
      regionId: region.utrecht,
      domain: UTRECHT_DOMAIN,
      mount: UTRECHT_MOUNT,
      routing: 'query',
    })

    const plain = await testData.createClient(payload, managerId, {
      label: 'Atlas Sitemap Reader',
      roles: ['sahaj-atlas-client'],
    })
    unownedClient = {
      id: plain.id,
      collection: 'clients',
      enabled: true,
      roles: ['sahaj-atlas-client'],
    }

    event.city = await createEvent({ title: 'Amsterdam Meditation', region: region.amsterdam })
    event.venue = await createEvent({ title: 'Hall Meditation', region: region.hall })
    event.utrecht = await createEvent({ title: 'Utrecht Meditation', region: region.utrecht })
    event.lyon = await createEvent({ title: 'Lyon Meditation', region: region.lyon })
    event.draft = await createEvent({
      title: 'Unpublished Meditation',
      region: region.amsterdam,
      _status: 'draft',
    })
    // A one-off whose only occurrence is long past, so `schedule.lastDate` (end
    // of that local day) is behind us. It stays *published* — its page must keep
    // resolving for a late seeker — so nothing but the read filter keeps it out.
    event.finished = await createEvent({
      title: 'Finished Meditation',
      region: region.amsterdam,
      schedule: { firstDate: '2020-05-01T10:00:00.000Z', firstDate_tz: 'Europe/London' },
    })
  })

  afterAll(async () => {
    await cleanup()
  })

  const routesFor = async (user: TestUser): Promise<string[]> =>
    (await callSitemap(user)).body.urls.map((url) => url.route)

  describe('auth gate', () => {
    it.each([
      ['unauthenticated callers', null],
      ['managers', { id: 1, collection: 'managers' }],
      ['unpublished (draft) clients', { id: 1, collection: 'clients', enabled: false }],
    ])('rejects %s with 403', async (_label, user) => {
      const { status } = await callSitemap(user as TestUser)
      expect(status).toBe(403)
    })
  })

  describe('ownership', () => {
    it('answers with the region subtree the caller owns, and the classes in it', async () => {
      const { status, body } = await callSitemap(nlClient)
      expect(status).toBe(200)
      expect(body.urls.map((url) => url.route)).toEqual([
        '/netherlands',
        '/netherlands/amsterdam',
        `/netherlands/amsterdam/${event.city}`,
        '/netherlands/amsterdam/community-hall',
        `/netherlands/amsterdam/community-hall/${event.venue}`,
      ])
    })

    // Owner decision (#1417): such a page is a name and an empty list. It still opens, and is
    // listed from its first class.
    it('leaves out a place with no class beneath it, though its page still resolves', async () => {
      expect(await routesFor(nlClient)).not.toContain('/netherlands/groningen')
      const seo = await callSeo('/netherlands/groningen', nlClient)
      expect(seo.canonical).toBe(`https://${NL_DOMAIN}${NL_MOUNT}/netherlands/groningen`)
    })

    // The rule that makes this endpoint safe to hand to a country-level client:
    // a city another client declared is canonically *that* client's, so
    // publishing it here would be a sitemap advertising somebody else's pages.
    it('carves out a subtree a nearer client owns', async () => {
      const nl = await routesFor(nlClient)
      expect(nl).not.toContain('/netherlands/utrecht')
      expect(nl).not.toContain(`/netherlands/utrecht/${event.utrecht}`)

      expect(await routesFor(utrechtClient)).toEqual([
        '/netherlands/utrecht',
        `/netherlands/utrecht/${event.utrecht}`,
      ])
    })

    it('never leaks a subtree nobody owns into a caller’s sitemap', async () => {
      for (const user of [nlClient, utrechtClient, unownedClient]) {
        const routes = await routesFor(user)
        expect(routes).not.toContain('/france')
        expect(routes).not.toContain('/france/lyon')
      }
    })

    // Owning no subtree is a state, not an error — and the count is the
    // consumer's only signal, so it must be able to read one.
    it('gives a client with no owned subtree an empty list, not a 404', async () => {
      const { status, body } = await callSitemap(unownedClient)
      expect(status).toBe(200)
      expect(body.urls).toEqual([])
      expect(body.generated).toEqual(expect.any(String))
    })

    // "Owns nothing" is a legitimate 200, so an id that matches no owner *because
    // it is unusable* would be indistinguishable from it — and a consumer told it
    // owns nothing publishes an empty sitemap, which is how a site asks to be
    // de-indexed. Fail loudly instead.
    it('refuses an unusable client id rather than reporting an empty sitemap', async () => {
      const { status, body } = await callSitemap({
        id: 'not-an-integer',
        collection: 'clients',
        enabled: true,
        roles: ['sahaj-atlas-client'],
      })
      expect(status).toBe(500)
      expect(body.urls).toBeUndefined()
    })
  })

  describe('what is publishable', () => {
    it('never lists an unpublished class', async () => {
      expect(await routesFor(nlClient)).not.toContain(`/netherlands/amsterdam/${event.draft}`)
    })

    // A finished class stays published so an old inbound link still lands
    // somewhere — but a sitemap asks a crawler to index a page, and a class that
    // no longer happens is not one to index. Same rule as the map feed and a
    // region page's listing.
    it('never lists a class whose schedule has run out, though its page still resolves', async () => {
      expect(await routesFor(nlClient)).not.toContain(`/netherlands/amsterdam/${event.finished}`)

      const doc = await payload.findByID({
        collection: 'events',
        id: event.finished,
        depth: 0,
        overrideAccess: true,
      })
      expect(doc._status).toBe('published')
      expect(doc.webUrl).toBeTruthy()
    })
  })

  /**
   * The claim the ticket exists for. A sitemap is the one artefact whose whole
   * job is to publish URLs a crawler will fetch, so a `loc` that disagrees with
   * the page's own `<link rel="canonical">` is a 404 submitted to Google on
   * purpose. Both endpoints must run one resolver, not compose two URLs.
   */
  describe('agreement with GET /api/atlas/seo', () => {
    it.each([
      ['path routing', () => nlClient],
      ['query routing', () => utrechtClient],
    ])('gives every loc byte-identical to /seo’s canonical (%s)', async (_label, user) => {
      const { body } = await callSitemap(user())
      expect(body.urls.length).toBeGreaterThan(0)

      for (const url of body.urls) {
        const seo = await callSeo(url.route, user())
        expect(seo.canonical, `canonical for ${url.route}`).toBe(url.loc)
        // …and the route round-trips: /seo resolved it to the same document,
        // rather than to an ancestor or a descendant that shares its trail.
        expect(seo.route, `route for ${url.route}`).toBe(url.route)
      }
    })

    it('builds each owner’s URLs on that owner’s own host and routing shape', async () => {
      const nl = await callSitemap(nlClient)
      for (const url of nl.body.urls.filter(({ route }) => route !== NL_HOME)) {
        expect(url.loc).toBe(`https://${NL_DOMAIN}${NL_MOUNT}${url.route}`)
      }

      const utrecht = await callSitemap(utrechtClient)
      for (const url of utrecht.body.urls.filter(({ route }) => route !== UTRECHT_HOME)) {
        expect(url.loc).toBe(`https://${UTRECHT_DOMAIN}${UTRECHT_MOUNT}?atlas=${url.route}`)
      }
    })

    // #1384
    it('lists a client’s own region once, as its mount page, and never as {mount}/{home}', async () => {
      const nl = await callSitemap(nlClient)
      const nlMount = `https://${NL_DOMAIN}${NL_MOUNT}`
      expect(nl.body.urls.filter(({ loc }) => loc === nlMount).map(({ route }) => route)).toEqual([
        NL_HOME,
      ])
      expect(nl.body.urls.some(({ loc }) => loc.endsWith(NL_HOME))).toBe(false)

      const utrecht = await callSitemap(utrechtClient)
      const utrechtMount = `https://${UTRECHT_DOMAIN}${UTRECHT_MOUNT}`
      expect(
        utrecht.body.urls.filter(({ loc }) => loc === utrechtMount).map(({ route }) => route),
      ).toEqual([UTRECHT_HOME])
    })

    // sydevs/SahajAtlasWordpress#117
    it('lists the home view the host sends as its mount page, ahead of the stored one', async () => {
      const AMSTERDAM = '/netherlands/amsterdam'
      const nlMount = `https://${NL_DOMAIN}${NL_MOUNT}`
      const sent = await callSitemap(nlClient, { home: AMSTERDAM })
      expect(sent.body.urls.find(({ route }) => route === AMSTERDAM)?.loc).toBe(nlMount)
      expect(sent.body.urls.find(({ route }) => route === NL_HOME)?.loc).toBe(
        `${nlMount}${NL_HOME}`,
      )

      const ignored = await callSitemap(nlClient, { home: 'not a route' })
      expect(ignored.body.urls.find(({ route }) => route === NL_HOME)?.loc).toBe(nlMount)

      // An empty one names no home view, so the region the service claims is the mount page.
      const none = await callSitemap(nlClient, { home: '' })
      expect(none.status).toBe(200)
      expect(none.body.urls.find(({ route }) => route === NL_HOME)?.loc).toBe(nlMount)
    })
  })

  /**
   * The canonical fallback client (#652) — the half that needs a database.
   *
   * Declared last, so every case above ran against the pre-#652 world; `france` and
   * `lyon` stay unclaimed throughout, which is what makes them the complement.
   *
   * It is the one service that may own with no region (`validateCanonicalOwnership`).
   */
  describe('canonical fallback client', () => {
    const WM_DOMAIN = 'wemeditate.com'
    const WM_MOUNT = '/map'
    let fallbackClient: TestUser

    const setFallback = (clientId: number | null) =>
      payload.updateGlobal({
        slug: 'sy-atlas-config',
        // `availableLocales` is required (#705), and this is a partial update —
        // Payload validates the merged document, so a row that never had one is
        // refused.
        data: { canonicalFallbackClient: clientId, availableLocales: ['en'] } as never,
        overrideAccess: true,
      })

    beforeAll(async () => {
      // A root of its own, so the client declares a subtree like any other owner
      // *and* covers the remainder — the two halves the answer is a union of.
      region.belgium = await createRegion({ name: 'Belgium', slug: 'belgium', level: 'country' })
      region.ghent = await createRegion({
        name: 'Ghent',
        slug: 'ghent',
        level: 'city',
        parent: region.belgium,
      })
      await createEvent({ title: 'Ghent Meditation', region: region.ghent })
      fallbackClient = await createOwner({
        name: 'We Meditate',
        regionId: region.belgium,
        domain: WM_DOMAIN,
        mount: WM_MOUNT,
        routing: 'path',
      })
      await setFallback(Number(fallbackClient!.id))
    })

    afterAll(async () => {
      await setFallback(null)
    })

    it('publishes every route no other client owns, plus its own subtree', async () => {
      const routes = await routesFor(fallbackClient)

      // The complement: France, the city beneath it, and the class in that city
      // — the inventory that belonged to nobody's sitemap before this field.
      expect(routes).toContain('/france')
      expect(routes).toContain('/france/lyon')
      expect(routes).toContain(`/france/lyon/${event.lyon}`)
      // …and the subtree it declares itself, in the same sorted answer.
      expect(routes).toContain('/belgium')
      expect(routes).toEqual([...routes].sort())
    })

    it('still stops at a subtree another client owns', async () => {
      const routes = await routesFor(fallbackClient)
      for (const route of routes) expect(route.startsWith('/netherlands')).toBe(false)
    })

    it('changes no other client’s answer', async () => {
      expect(await routesFor(nlClient)).toEqual([
        '/netherlands',
        '/netherlands/amsterdam',
        `/netherlands/amsterdam/${event.city}`,
        '/netherlands/amsterdam/community-hall',
        `/netherlands/amsterdam/community-hall/${event.venue}`,
      ])
      expect(await routesFor(unownedClient)).toEqual([])
    })

    // The second half of what the field buys: an unclaimed region's canonical
    // stops being asserted from env vars and becomes the host the verification
    // job observed — and `/seo` and the sitemap move together, because both run
    // `listedPagesFor`.
    it('builds the unclaimed routes on the fallback client’s verified host', async () => {
      const { body } = await callSitemap(fallbackClient)
      expect(body.urls.length).toBeGreaterThan(0)

      for (const url of body.urls) {
        expect(url.loc).toBe(
          url.route === '/belgium'
            ? `https://${WM_DOMAIN}${WM_MOUNT}`
            : `https://${WM_DOMAIN}${WM_MOUNT}${url.route}`,
        )
        const seo = await callSeo(url.route, fallbackClient)
        expect(seo.canonical, `canonical for ${url.route}`).toBe(url.loc)
      }
    })

    /** One row per language, and which site lists it (#1417). */
    describe('languages', () => {
      const NL_PAGE = '/nl/lessen'
      let dutch: string

      const setLocales = (locales: string[]) =>
        payload.updateGlobal({
          slug: 'sy-atlas-config',
          data: { availableLocales: locales } as never,
          overrideAccess: true,
        })
      /** The NL service's checked pages: its main one, and any `others` beside it. */
      const setNlPages = (...others: Array<{ mount: string; locale: string }>) =>
        payload.update({
          collection: 'clients',
          id: Number(nlClient!.id),
          data: {
            systemMeta: {
              pages: Object.fromEntries(
                [{ mount: NL_MOUNT }, ...others].map((page) => [
                  `https://${NL_DOMAIN}${page.mount}`,
                  testData.mapPageRecord({ domain: NL_DOMAIN, routing: 'path', ...page }),
                ]),
              ),
            },
          } as never,
          overrideAccess: true,
        })
      const localesAt = async (user: TestUser, route: string) =>
        (await callSitemap(user)).body.urls
          .filter((url) => url.route === route)
          .map(({ locale }) => locale)

      beforeAll(async () => {
        await setLocales(['en', 'de', 'fr', 'nl'])
        // The NL service's main page is in English, and it publishes Dutch on a second one.
        await setNlPages({ mount: NL_PAGE, locale: 'nl' })
        const id = await createEvent({
          title: 'Dutch Meditation',
          region: region.hall,
          languages: ['nl', 'de'],
        })
        dutch = `/netherlands/amsterdam/community-hall/${id}`
        event.dutch = id
      })

      afterAll(async () => {
        await payload.delete({ collection: 'events', id: event.dutch, overrideAccess: true })
        await setNlPages()
        await setLocales(['en'])
      })

      it('lists a class on its owner’s main page and in each language it is offered in', async () => {
        expect(await localesAt(nlClient, dutch)).toEqual(['en', 'nl'])
        // The owner has no German page, so We Meditate's is the canonical one, and its to list.
        expect(await localesAt(fallbackClient, dutch)).toEqual(['de'])
      })

      it('lists a place in the languages of every class beneath it', async () => {
        expect(await localesAt(nlClient, '/netherlands/amsterdam')).toEqual(['en', 'nl'])
        expect(await localesAt(fallbackClient, '/netherlands/amsterdam')).toEqual(['de'])
        expect(await localesAt(fallbackClient, '/france/lyon')).toEqual(['en'])
      })

      it('lists a new language from the save that opens a class in it, and drops it after the last', async () => {
        const lyon = async () => {
          const { alternates } = await callSeo('/france/lyon', fallbackClient)
          return [
            await localesAt(fallbackClient, '/france/lyon'),
            alternates.map(({ hreflang }) => hreflang).filter((lang) => lang !== 'x-default'),
          ]
        }
        expect(await lyon()).toEqual([['en'], ['en']])
        const id = await createEvent({ region: region.lyon, languages: ['fr'] })
        try {
          expect(await lyon()).toEqual([
            ['en', 'fr'],
            ['en', 'fr'],
          ])
        } finally {
          await payload.delete({ collection: 'events', id, overrideAccess: true })
        }
        expect(await lyon()).toEqual([['en'], ['en']])
      })

      it('lists the world list in every enabled locale, on the fallback client alone', async () => {
        expect(await localesAt(fallbackClient, '/world')).toEqual(['de', 'en', 'fr', 'nl'])
        expect(await localesAt(nlClient, '/world')).toEqual([])
      })

      // We Meditate's own shape: worldwide, so its bare page is the world list.
      it('lists the world list at the bare page of a fallback client with no region', async () => {
        const save = (data: Record<string, unknown>) =>
          payload.update({
            collection: 'clients',
            id: Number(fallbackClient!.id),
            data: data as never,
            overrideAccess: true,
          })
        // Moving a service releases its ownership, so claiming it back is a second save.
        const moveTo = async (regionId: number | null) => {
          await save({ region: regionId })
          await save({ canonical: { owned: true } })
        }
        const english = async (query: Record<string, unknown> = {}) =>
          new Map(
            (await callSitemap(fallbackClient, query)).body.urls
              .filter(({ locale }) => locale === 'en')
              .map(({ route, loc }) => [route, loc]),
          )
        const mount = `https://${WM_DOMAIN}${WM_MOUNT}`

        await moveTo(null)
        try {
          expect(await localesAt(fallbackClient, '/')).toEqual(['de', 'en', 'fr', 'nl'])
          const bare = await english()
          expect(bare.get('/')).toBe(mount)
          expect(bare.get('/belgium')).toBe(`${mount}/belgium`)

          const homed = await english({ home: '/france' })
          expect(homed.get('/france')).toBe(mount)
          expect(homed.get('/world')).toBe(`${mount}/world`)
          expect(homed.has('/')).toBe(false)
        } finally {
          await moveTo(region.belgium)
        }
      })

      it('gives every row the canonical /seo answers in its locale, and lists no URL twice', async () => {
        const rows = []
        for (const user of [nlClient, utrechtClient, fallbackClient]) {
          const { body } = await callSitemap(user)
          expect(body.urls.length).toBeGreaterThan(0)
          for (const url of body.urls) {
            const seo = await callSeo(url.route, user, url.locale)
            expect(seo.canonical, `${url.route} in ${url.locale}`).toBe(url.loc)
            expect(seo.alternates).toContainEqual({ hreflang: url.locale, href: url.loc })
          }
          rows.push(...body.urls)
        }
        expect(new Set(rows.map(({ loc }) => loc)).size).toBe(rows.length)
      })

      it('canonicalises an unlisted language to English where offered, else the first offered', async () => {
        const english = await callSeo(`/netherlands/amsterdam/${event.city}`, nlClient, 'fr')
        expect(english.canonical).toBe(
          `https://${NL_DOMAIN}${NL_MOUNT}/netherlands/amsterdam/${event.city}`,
        )
        // Offered in Dutch and German, and German is first in the operator's order.
        const german = await callSeo(dutch, nlClient, 'fr')
        expect(german.canonical).toContain('/de/')
      })
    })

    /**
     * The clause the other cases cannot reach, and the reason it exists.
     *
     * Failed verification does not clear `verified` (`buildVerificationState`), while the job
     * switches `canonical.enabled` off after repeated failures (`VerifyEmbeds.updateSql`) — so
     * reading `verified` alone lets a client the job gave up on speak for unclaimed pages.
     */
    it('ignores a client the verification job switched off, verified snapshot and all', async () => {
      region.austria = await createRegion({ name: 'Austria', slug: 'austria', level: 'country' })
      const lapsed = await createOwner({
        name: 'Lapsed Atlas Client',
        regionId: region.austria,
        domain: 'lapsed.test',
        mount: '/map',
        routing: 'path',
      })
      const stored = await payload.findByID({
        collection: 'clients',
        id: Number(lapsed!.id),
        depth: 0,
        overrideAccess: true,
      })
      await payload.update({
        collection: 'clients',
        id: Number(lapsed!.id),
        // Spread, so the verified snapshot survives exactly as the job leaves it.
        data: { canonical: { ...stored.canonical, owned: false } } as never,
        overrideAccess: true,
      })

      await setFallback(Number(lapsed!.id))
      try {
        expect(await routesFor(lapsed)).toEqual([])
        const seo = await callSeo('/france', nlClient)
        expect(seo.canonical).not.toContain('lapsed.test')
      } finally {
        await setFallback(Number(fallbackClient!.id))
      }
    })

    it('reverts to the env-var surface when the named client cannot publish', async () => {
      // `unownedClient` is published and readable but declares no canonical
      // ownership at all — the "named a client whose embed has not verified"
      // case, which must read exactly as an unset field does.
      await setFallback(Number(unownedClient!.id))
      try {
        expect(await routesFor(unownedClient)).toEqual([])
        for (const user of [nlClient, utrechtClient, fallbackClient]) {
          expect(await routesFor(user)).not.toContain('/france')
        }
        const seo = await callSeo('/france', nlClient)
        expect(seo.canonical).not.toContain(WM_DOMAIN)
      } finally {
        await setFallback(Number(fallbackClient!.id))
      }
    })
  })

  describe('a locale it is sent', () => {
    /**
     * The answer already holds a row per language, so the one the caller asks in moves
     * nothing (#1391). `generated` is a timestamp, so the comparison is of `urls`, which is
     * the whole of the rest of the body.
     */
    it('publishes the same URLs with and without one', async () => {
      const plain = await callSitemap(nlClient)
      const french = await callSitemap(nlClient, {}, 'fr')
      expect(french.status).toBe(200)
      expect(french.body.urls).toEqual(plain.body.urls)
    })

    it('while that same request does move a document’s own webUrl', async () => {
      // Without this the case above would pass on a request that named nothing.
      // The NL client publishes no French page, so a French read of one of its
      // own regions resolves to We Meditate's instead.
      const { docs } = await payload.find({
        collection: 'regions',
        where: { id: { equals: region.amsterdam } },
        depth: 0,
        select: { webPath: true, webUrl: true },
        overrideAccess: true,
        req: mockReq(nlClient, {}, 'fr'),
      })
      const amsterdam = docs[0] as { webPath?: string | null; webUrl?: string | null }
      const published = (await callSitemap(nlClient)).body.urls.find(
        (url) => url.route === amsterdam.webPath,
      )
      expect(published?.loc).toBeTruthy()
      expect(amsterdam.webUrl).not.toBe(published?.loc)
    })
  })

  /** #1427: `lastmod` is the page's last change a visitor can see, never `updatedAt`. */
  describe('lastmod', () => {
    const pause = () => new Promise((resolve) => setTimeout(resolve, 5))
    let city: number
    let quiet: number
    let one: number
    let other: number

    const rowsOf = async () =>
      new Map((await callSitemap(nlClient)).body.urls.map((url) => [url.route, url] as const))
    const lastmodsOf = async () => {
      const rows = await rowsOf()
      return {
        event: rows.get(`/netherlands/lastmod-city/${one}`)?.lastmod,
        city: rows.get('/netherlands/lastmod-city')?.lastmod,
        country: rows.get('/netherlands')?.lastmod,
      }
    }
    const updatedAtOf = async (id: number) =>
      (
        await payload.findByID({
          collection: 'events',
          id,
          depth: 0,
          overrideAccess: true,
        })
      ).updatedAt

    beforeAll(async () => {
      city = await createRegion({
        name: 'Lastmod City',
        slug: 'lastmod-city',
        level: 'city',
        parent: region.netherlands,
      })
      one = await createEvent({ title: 'Lastmod One', region: city })
      other = await createEvent({ title: 'Lastmod Other', region: city })
      // Loaded the way the preview fixture is, naming no date.
      quiet = await payload
        .create({
          collection: 'regions',
          overrideAccess: true,
          context: { fixture: true },
          data: {
            label: 'Quiet City',
            slug: 'quiet-city',
            level: 'city',
            mapboxId: 'sitemap-quiet-city',
            parent: region.netherlands,
          } as never,
        })
        .then((doc) => doc.id)
    })

    it.each([
      ['title', { title: 'Lastmod One, renamed' }],
      ['schedule', { schedule: { ...SCHEDULE, weekdays: ['TU'] as ['TU'] } }],
      [
        'address',
        {
          address: {
            street: '99 Moved St',
            city: 'Amsterdam',
            country: 'NL',
            latitude: 52.37,
            longitude: 4.89,
          },
        },
      ],
    ])('moves with a change to the %s, and every region above', async (_name, data) => {
      const before = await lastmodsOf()
      await pause()
      await payload.update({ collection: 'events', id: one, data, overrideAccess: true })
      const after = await lastmodsOf()
      expect(after.event! > before.event!).toBe(true)
      expect(after.city).toBe(after.event)
      expect(after.country).toBe(after.event)
    })

    it('does not move for a verification, a reminder, a quality count or a plain re-save', async () => {
      const before = await lastmodsOf()
      const updatedAt = await updatedAtOf(one)
      const doc = await payload.findByID({
        collection: 'events',
        id: one,
        depth: 0,
        overrideAccess: true,
      })
      await pause()
      await payload.update({
        collection: 'events',
        id: one,
        overrideAccess: true,
        data: {
          qualityOpenCount: 4,
          nextCheckAt: '2030-01-01T00:00:00.000Z',
          verificationStage: 'reminded',
        },
      })
      // A script rewriting what a page shows with what it already shows, spelled afresh: the same
      // instant without milliseconds, a number as a string, rows with new ids.
      await payload.update({
        collection: 'events',
        id: one,
        overrideAccess: true,
        data: {
          titleTranslations: (doc.titleTranslations ?? []).map(({ language, value }) => ({
            language,
            value,
          })),
          address: { ...doc.address, latitude: String(doc.address?.latitude) as never },
          schedule: {
            ...doc.schedule!,
            firstDate: doc.schedule!.firstDate.replace('.000Z', '+00:00'),
          },
          languages: [...doc.languages!],
          region: city,
          eventType: doc.eventType,
        },
      })
      expect(await lastmodsOf()).toEqual(before)
      // `updatedAt` is as it was: any write moves it.
      expect((await updatedAtOf(one)) > updatedAt).toBe(true)
    })

    it('does not move for a draft save, and moves on publishing it', async () => {
      const before = await lastmodsOf()
      await pause()
      await payload.update({
        collection: 'events',
        id: one,
        draft: true,
        overrideAccess: true,
        data: { title: 'Lastmod One, drafted', _status: 'draft' },
      })
      expect(await lastmodsOf()).toEqual(before)
      await pause()
      await payload.update({
        collection: 'events',
        id: one,
        overrideAccess: true,
        data: { _status: 'published' },
      })
      expect((await lastmodsOf()).event! > before.event!).toBe(true)
    })

    it('does not move for a manager re-saving the same rows, padded as their read pads them', async () => {
      const before = await lastmodsOf()
      const stored = await payload.findByID({
        collection: 'events',
        id: one,
        depth: 0,
        overrideAccess: true,
      })
      const manager = await testData.authUser(
        payload,
        await testData.createManager(payload, { type: 'admin' }),
      )
      await pause()
      await payload.update({
        collection: 'events',
        id: one,
        overrideAccess: true,
        user: manager,
        data: {
          titleTranslations: [
            ...(stored.titleTranslations ?? []).map(({ language, value }) => ({ language, value })),
            { language: 'fr', value: null },
          ],
          address: { street: stored.address?.street },
        },
      })
      expect(await lastmodsOf()).toEqual(before)
    })

    it('does not move on publishing a draft that changed nothing a visitor sees', async () => {
      const before = await lastmodsOf()
      await pause()
      await payload.update({
        collection: 'events',
        id: one,
        draft: true,
        overrideAccess: true,
        data: { qualityOpenCount: 9, _status: 'draft' },
      })
      await payload.update({
        collection: 'events',
        id: one,
        overrideAccess: true,
        data: { _status: 'published' },
      })
      expect(await lastmodsOf()).toEqual(before)
    })

    it('treats a bulk rewrite like any other: only a visible change moves a date', async () => {
      const where = { id: { in: [one, other] } }
      const before = await lastmodsOf()
      const otherBefore = (await rowsOf()).get(`/netherlands/lastmod-city/${other}`)?.lastmod
      await pause()
      await payload.update({
        collection: 'events',
        where,
        overrideAccess: true,
        data: { qualityOpenCount: 1 },
      })
      expect(await lastmodsOf()).toEqual(before)
      await payload.update({
        collection: 'events',
        where,
        overrideAccess: true,
        data: { onlineUrl: 'https://example.com/bulk' },
      })
      const after = await lastmodsOf()
      expect(after.event! > before.event!).toBe(true)
      const otherAfter = (await rowsOf()).get(`/netherlands/lastmod-city/${other}`)?.lastmod
      expect(otherAfter! > otherBefore!).toBe(true)
    })

    it('dates a region by its own subtitle and parent, not by its bbox or managers', async () => {
      const own = await payload.create({
        collection: 'regions',
        overrideAccess: true,
        data: {
          label: 'Own City',
          slug: 'own-city',
          level: 'city',
          mapboxId: 'sitemap-own-city',
          parent: region.netherlands,
        } as never,
      })
      const dateOf = async () =>
        (
          await payload.findByID({
            collection: 'regions',
            id: own.id,
            depth: 0,
            overrideAccess: true,
          })
        ).contentChangedAt
      const first = await dateOf()
      expect(first).toBeTruthy()
      await pause()
      await payload.update({
        collection: 'regions',
        id: own.id,
        overrideAccess: true,
        data: { managers: [managerId], bbox: [4, 52, 5, 53] } as never,
      })
      expect(await dateOf()).toBe(first)
      await pause()
      await payload.update({
        collection: 'regions',
        id: own.id,
        overrideAccess: true,
        data: { subtitle: 'The old town' },
      })
      const edited = await dateOf()
      expect(edited! > first!).toBe(true)

      // A move changes its breadcrumbs and its path.
      const land = await createRegion({
        name: 'Lastmod Land',
        slug: 'lastmod-land',
        level: 'country',
      })
      await pause()
      await payload.update({
        collection: 'regions',
        id: own.id,
        overrideAccess: true,
        data: { parent: land },
      })
      expect((await dateOf())! > edited!).toBe(true)
    })

    describe('a class leaving or joining a region’s list stamps the regions', () => {
      let a: number
      let b: number
      let mover: number
      const pause5 = () => new Promise((resolve) => setTimeout(resolve, 5))
      const stamp = async (id: number) =>
        (
          await payload.findByID({
            collection: 'regions',
            id,
            depth: 0,
            overrideAccess: true,
          })
        ).contentChangedAt
      const regionDates = async () => ({
        a: await stamp(a),
        b: await stamp(b),
        country: await stamp(region.netherlands),
      })

      beforeAll(async () => {
        a = await createRegion({
          name: 'Move A',
          slug: 'move-a',
          level: 'city',
          parent: region.netherlands,
        })
        b = await createRegion({
          name: 'Move B',
          slug: 'move-b',
          level: 'city',
          parent: region.netherlands,
        })
        mover = await createEvent({ title: 'Mover', region: a })
      })

      it('moves both chains when a class moves from one city to another', async () => {
        const before = await regionDates()
        await pause5()
        await payload.update({
          collection: 'events',
          id: mover,
          overrideAccess: true,
          data: { region: b },
        })
        const after = await regionDates()
        expect(after.a! > before.a!).toBe(true)
        expect(after.b! > before.b!).toBe(true)
        expect(after.country! > before.country!).toBe(true)
      })

      it('does not lower a city’s date when its newest class is unpublished', async () => {
        // An older class stays listed, so the city keeps a row.
        await createEvent({ title: 'Stays', region: b })
        await pause5()
        await payload.update({
          collection: 'events',
          id: mover,
          overrideAccess: true,
          data: { title: 'Mover, newest', _status: 'published' },
        })
        const before = (await rowsOf()).get('/netherlands/move-b')?.lastmod
        await pause5()
        await payload.update({
          collection: 'events',
          id: mover,
          overrideAccess: true,
          data: { _status: 'draft' },
        })
        const after = (await rowsOf()).get('/netherlands/move-b')?.lastmod
        expect(after! >= before!).toBe(true)
      })

      it('stamps no region for a write a visitor does not see', async () => {
        await payload.update({
          collection: 'events',
          id: mover,
          overrideAccess: true,
          data: { _status: 'published' },
        })
        const before = await regionDates()
        await pause5()
        await payload.update({
          collection: 'events',
          id: mover,
          overrideAccess: true,
          data: { qualityOpenCount: 7, verificationStage: 'reminded' },
        })
        expect(await regionDates()).toEqual(before)
      })

      it('stamps a venue’s whole chain when a published class is created there, and on trash and restore', async () => {
        const venue = await createRegion({
          name: 'Move Venue',
          slug: 'move-venue',
          level: 'venue',
          parent: b,
        })
        const chain = async () => ({
          venue: await stamp(venue),
          b: await stamp(b),
          country: await stamp(region.netherlands),
        })
        const start = await chain()
        await pause5()
        const inVenue = await createEvent({ title: 'In the venue', region: venue })
        const created = await chain()
        expect(created.venue! > start.venue!).toBe(true)
        expect(created.b! > start.b!).toBe(true)
        expect(created.country! > start.country!).toBe(true)

        await pause5()
        await payload.update({
          collection: 'events',
          id: inVenue,
          overrideAccess: true,
          data: { deletedAt: new Date().toISOString() },
        })
        const trashed = await chain()
        expect(trashed.venue! > created.venue!).toBe(true)
        expect(trashed.country! > created.country!).toBe(true)

        await pause5()
        await payload.update({
          collection: 'events',
          id: inVenue,
          overrideAccess: true,
          trash: true,
          data: { deletedAt: null },
        })
        const restored = await chain()
        expect(restored.venue! > trashed.venue!).toBe(true)
        expect(restored.b! > trashed.b!).toBe(true)
      })

      it('stays quiet for an autosave over a published class', async () => {
        const live = await createEvent({ title: 'Autosaved', region: b })
        const before = await regionDates()
        await pause5()
        await payload.update({
          collection: 'events',
          id: live,
          draft: true,
          autosave: true,
          overrideAccess: true,
          data: { title: 'Autosaved, edited' },
        })
        expect(await regionDates()).toEqual(before)
      })

      it('stamps the region of a class whose write names a narrow select', async () => {
        // `select: {}` leaves a hook's `doc` as `{ id }`, so the listing cannot be read from it.
        const narrowed = await createEvent({ title: 'Narrowed', region: b })
        await payload.update({
          collection: 'events',
          id: narrowed,
          overrideAccess: true,
          data: { deletedAt: new Date().toISOString() },
        })
        const trashed = await stamp(b)
        await pause5()
        await payload.update({
          collection: 'events',
          id: narrowed,
          overrideAccess: true,
          trash: true,
          select: {},
          data: { deletedAt: null },
        })
        const restored = await stamp(b)
        expect(restored! > trashed!).toBe(true)

        await pause5()
        await payload.delete({
          collection: 'events',
          id: narrowed,
          overrideAccess: true,
          select: {},
        })
        expect((await stamp(b))! > restored!).toBe(true)
      })

      it('stamps the regions once the job marks an ended class finished, and not when it is then trashed', async () => {
        const ended = await createEvent({
          title: 'Long over',
          region: b,
          schedule: { firstDate: '2020-05-01T10:00:00.000Z', firstDate_tz: 'Europe/London' },
        })
        const listed = await regionDates()
        await pause5()
        await payload.update({
          collection: 'events',
          id: ended,
          overrideAccess: true,
          context: withActor({ skipVerifyHook: true }, EVENT_MACHINE, 'job:expireEvents'),
          data: { verificationStage: 'finished' },
        })
        const finished = await regionDates()
        expect(finished.b! > listed.b!).toBe(true)
        expect(finished.country! > listed.country!).toBe(true)

        await pause5()
        await payload.update({
          collection: 'events',
          id: ended,
          overrideAccess: true,
          data: { deletedAt: new Date().toISOString() },
        })
        expect(await regionDates()).toEqual(finished)
      })

      it('stamps the live region and the new one when a pending draft that moved a class is published', async () => {
        const id = await createEvent({ title: 'Moved in a draft', region: a })
        const before = await regionDates()
        await pause5()
        await payload.update({
          collection: 'events',
          id,
          draft: true,
          overrideAccess: true,
          data: { region: b },
        })
        expect(await regionDates()).toEqual(before)
        await payload.update({
          collection: 'events',
          id,
          overrideAccess: true,
          data: { _status: 'published' },
        })
        const after = await regionDates()
        expect(after.a! > before.a!).toBe(true)
        expect(after.b! > before.b!).toBe(true)
      })

      it('dates a class restored from the trash', async () => {
        const back = await createEvent({ title: 'Brought back', region: b })
        await payload.update({
          collection: 'events',
          id: back,
          overrideAccess: true,
          data: { deletedAt: new Date().toISOString() },
        })
        const dateOf = async () =>
          (
            await payload.findByID({
              collection: 'events',
              id: back,
              depth: 0,
              overrideAccess: true,
              trash: true,
            })
          ).contentChangedAt
        const trashed = await dateOf()
        await pause5()
        await payload.update({
          collection: 'events',
          id: back,
          overrideAccess: true,
          trash: true,
          data: { deletedAt: null },
        })
        expect((await dateOf())! > trashed!).toBe(true)
      })

      it('dates the old and the new parent when a region holding a class moves', async () => {
        const oldParent = await createRegion({
          name: 'Reparent Old',
          slug: 'reparent-old',
          level: 'region',
          parent: region.netherlands,
        })
        const newParent = await createRegion({
          name: 'Reparent New',
          slug: 'reparent-new',
          level: 'region',
          parent: region.netherlands,
        })
        const mid = await createRegion({
          name: 'Reparent Mid',
          slug: 'reparent-mid',
          level: 'city',
          parent: oldParent,
        })
        await createEvent({ title: 'Under the move', region: mid })
        const before = { old: await stamp(oldParent), next: await stamp(newParent) }
        await pause5()
        await payload.update({
          collection: 'regions',
          id: mid,
          overrideAccess: true,
          data: { parent: newParent },
        })
        expect((await stamp(oldParent))! > before.old!).toBe(true)
        expect((await stamp(newParent))! > before.next!).toBe(true)
      })

      it('stamps nothing for a move that validation refuses, even in a bulk write', async () => {
        const parent = await createRegion({
          name: 'Refused Parent',
          slug: 'refused-parent',
          level: 'region',
          parent: region.netherlands,
        })
        const child = await createRegion({
          name: 'Refused Child',
          slug: 'refused-child',
          level: 'city',
          parent,
        })
        // A city cannot sit beneath another city.
        const other = await createRegion({
          name: 'Refused Other',
          slug: 'refused-other',
          level: 'city',
          parent,
        })
        const before = { parent: await stamp(parent), other: await stamp(other) }
        await pause5()
        const { errors } = await payload.update({
          collection: 'regions',
          where: { id: { equals: child } },
          overrideAccess: true,
          data: { parent: other },
        })
        expect(errors).toHaveLength(1)
        expect(await stamp(parent)).toBe(before.parent)
        expect(await stamp(other)).toBe(before.other)
      })

      it('stamps the region of a class deleted for good', async () => {
        const before = await regionDates()
        await pause5()
        await payload.delete({ collection: 'events', id: mover, overrideAccess: true })
        expect((await stamp(b))! > before.b!).toBe(true)
      })
    })

    it('dates a row with no recorded change by its creation, and every row has a lastmod', async () => {
      const loaded = await payload
        .create({
          collection: 'events',
          overrideAccess: true,
          context: { fixture: true },
          data: createData<'events'>({
            title: 'Unrecorded',
            languages: ['en'],
            registrationMode: 'sahaj-atlas',
            manager: managerId,
            schedule: SCHEDULE,
            eventType: 'offline',
            region: quiet,
            address: {
              street: '1 Quiet St',
              city: 'Utrecht',
              country: 'NL',
              latitude: 52.09,
              longitude: 5.12,
            },
            _status: 'published',
          }),
        })
        .then((doc) => doc.id)
      const rows = await rowsOf()
      const row = rows.get(`/netherlands/quiet-city/${loaded}`)
      expect(row).toBeDefined()
      const stored = await payload.findByID({
        collection: 'events',
        id: loaded,
        depth: 0,
        overrideAccess: true,
      })
      expect(stored.contentChangedAt).toBeNull()
      expect(row?.lastmod).toBe(stored.createdAt)
      expect(rows.get('/netherlands/quiet-city')?.lastmod).toEqual(expect.any(String))
      for (const [route, url] of rows) {
        expect(url.lastmod, route).toEqual(expect.any(String))
      }
    })

    it('dates a region by the newest of itself and the classes beneath it', async () => {
      const rows = await rowsOf()
      const newest = [
        rows.get(`/netherlands/lastmod-city/${one}`),
        rows.get(`/netherlands/lastmod-city/${other}`),
      ]
        .map((row) => row!.lastmod!)
        .sort()
        .at(-1)
      expect(rows.get('/netherlands/lastmod-city')?.lastmod).toBe(newest)
    })
  })

  describe('response envelope', () => {
    // This answer differs per API key, unlike /seo. `Vary: Authorization` is
    // what keeps the edge from serving one client's owned routes to another.
    it('is edge-cached per API key, not shared across clients', async () => {
      const { headers } = await callSitemap(nlClient)
      expect(headers.get('Vary')).toBe('Authorization')
      expect(headers.get('Cache-Control')).toContain('s-maxage=')
      expect(headers.get('Cache-Tag')).toBe('events,regions')
    })

    it('stamps the moment it was built', async () => {
      const before = Date.now()
      const { body } = await callSitemap(nlClient)
      const generated = Date.parse(body.generated)
      expect(Number.isNaN(generated)).toBe(false)
      expect(generated).toBeGreaterThanOrEqual(before - 1000)
    })
  })
})
