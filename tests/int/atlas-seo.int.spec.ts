import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { atlasSeo } from '@/endpoints/atlas/seo'
import type { AtlasSeoResponse } from '@/endpoints/responseTypes'
import { serverEnv } from '@/lib/env'
import { machineFileFor } from '@/lib/translations/availableLocales'
import type { Event } from '@/payload-types'

import { createData, testData, type FixtureOverrides } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

/**
 * `GET /api/atlas/seo` (#645) — the half that needs a database: resolving a
 * route to a document, reading the canonical rather than rebuilding it, and
 * walking the region tree for breadcrumbs and a descendant-inclusive listing.
 * The pure shaping rules are in `tests/unit/atlas-seo-document.spec.ts`.
 *
 * The tree, built once for the suite:
 *
 *   united-kingdom      ← owned by an atlas client (path routing, mount `/map`)
 *   └─ greater-london       + one event
 *       └─ meeting-hall     + one event   ← a shared venue under the city
 *   france              ← unowned, so it falls back to the We Meditate surface
 *   └─ sandbox-city         ← where cases that create their own class put it
 *       └─ universität-trier  ← a native-letter slug, for the NFC cases
 *
 * Ownership at the country level and a venue under a city are both
 * load-bearing: the first proves the canonical is read per document rather than
 * composed from one base, and the second proves a city's page lists classes
 * held at its venues. `sandbox-city` keeps the UK listing counts independent of
 * which cases have run, so nothing here depends on declaration order.
 */

type TestUser = {
  id: number | string
  collection: string
  enabled?: boolean
  roles?: string[]
} | null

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

const OWNER_DOMAIN = 'sahajayoga.org.uk'
const OWNER_MOUNT = '/map'
/** The owning service's atlas address, and the record the checks left on it. */
const OWNER_KEY = `https://${OWNER_DOMAIN}${OWNER_MOUNT}`
const OWNER_PAGE = {
  verified: {
    domain: OWNER_DOMAIN,
    mount: OWNER_MOUNT,
    widgetVersion: 2,
    at: '2026-08-18T00:00:00.000Z',
  },
  failureCount: 0,
  attempts: [],
  // The shape is the derived verdict (#644).
  routingProbe: { at: '2026-08-18T00:00:00.000Z', verdict: 'path', failedAttempts: 0 },
}

describe('atlasSeo endpoint', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let client: TestUser
  /** The client that owns the United Kingdom, so `/` is its home region. */
  let owner: TestUser
  let managerId: number

  const region: Record<string, number> = {}
  const event: Record<string, number> = {}

  async function callSeo(
    query: Record<string, unknown>,
    user: TestUser = client,
  ): Promise<{ status: number; headers: Headers; body: SeoBody }> {
    const req = {
      payload,
      query,
      headers: new Headers(),
      routeParams: {},
      context: {},
      user,
    } as unknown as PayloadRequest
    const response = (await atlasSeo.handler(req)) as Response
    return { status: response.status, headers: response.headers, body: await response.json() }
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
          name: args.name,
          slug: args.slug,
          level: args.level,
          mapboxId: `seo-${args.slug}`,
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
            city: 'London',
            country: 'GB',
            latitude: 51.5,
            longitude: -0.12,
          },
          _status: 'published',
          ...overrides,
        }),
      })
      .then((doc) => doc.id)

  const readRegion = (id: number) =>
    payload.findByID({ collection: 'regions', id, depth: 0, overrideAccess: true })

  const readEvent = (id: number) =>
    payload.findByID({ collection: 'events', id, depth: 0, overrideAccess: true })

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup

    const manager = await testData.createManager(payload, {
      name: 'SEO Manager',
      email: 'seo-manager@example.com',
    })
    managerId = manager.id

    region.uk = await createRegion({
      name: 'United Kingdom',
      slug: 'united-kingdom',
      level: 'country',
    })
    region.london = await createRegion({
      name: 'Greater London',
      slug: 'greater-london',
      level: 'city',
      parent: region.uk,
    })
    region.hall = await createRegion({
      name: 'Meeting Hall',
      slug: 'meeting-hall',
      level: 'venue',
      parent: region.london,
    })
    region.france = await createRegion({ name: 'France', slug: 'france', level: 'country' })
    // Somewhere for the cases that create their own class to put it. The
    // region-listing assertions below count what is under `united-kingdom`, so
    // a case adding a class there would couple those assertions to file order.
    region.sandbox = await createRegion({
      name: 'Sandbox City',
      slug: 'sandbox-city',
      level: 'city',
      parent: region.france,
    })

    // A native-letter slug, for the NFD route case below. It hangs under France
    // so the `united-kingdom` subtree counts above stay untouched.
    region.trier = await createRegion({
      name: 'Universit\u00e4t Trier',
      slug: 'universit\u00e4t-trier',
      level: 'venue',
      parent: region.sandbox,
    })

    // The host/mount/routing a canonical is built from live on the atlas
    // address's record in `canonical.pages` — job-written from what the CMS
    // observed on the live page — so both halves have to be set for a client to
    // own anything (#633's trust boundary, consumed by #640).
    const ownerDoc = await testData.createClient(payload, managerId, {
      label: 'UK Atlas Client',
      roles: ['sahaj-atlas-client'],
      region: region.uk,
      site: { domain: OWNER_DOMAIN, page: OWNER_MOUNT },
      canonical: {
        owned: true,
        pages: { [OWNER_KEY]: OWNER_PAGE },
      },
      enabled: true,
    } as never)
    owner = {
      id: ownerDoc.id,
      collection: 'clients',
      enabled: true,
      roles: ['sahaj-atlas-client'],
    }

    const clientDoc = await testData.createClient(payload, managerId, {
      label: 'Atlas SEO Reader',
      roles: ['sahaj-atlas-client'],
    })
    client = {
      id: clientDoc.id,
      collection: 'clients',
      enabled: true,
      roles: ['sahaj-atlas-client'],
    }

    event.city = await createEvent({ title: 'City Meditation', region: region.london })
    event.venue = await createEvent({ title: 'Venue Meditation', region: region.hall })
    event.draft = await createEvent({
      title: 'Unpublished Meditation',
      region: region.london,
      _status: 'draft',
    })
    // France stays empty on purpose: it is here only to exercise the unowned
    // fallback, and an event can only attach to a city or a venue anyway.
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('auth gate', () => {
    it.each([
      ['unauthenticated callers', null],
      ['managers', { id: 1, collection: 'managers' }],
      ['unpublished (draft) clients', { id: 1, collection: 'clients', enabled: false }],
    ])('rejects %s with 403', async (_label, user) => {
      const { status } = await callSeo({ route: '/united-kingdom' }, user as TestUser)
      expect(status).toBe(403)
    })
  })

  describe('query validation', () => {
    it('requires a route', async () => {
      expect((await callSeo({})).status).toBe(400)
    })

    it('refuses a locale the CMS is not translated into, and names the accepted set', async () => {
      const { status, body } = await callSeo({ route: '/united-kingdom', locale: 'xx' })
      expect(status).toBe(400)
      expect(JSON.stringify(body.errors)).toContain('pt-BR')
    })
  })

  describe('region routes', () => {
    it('resolves a region path in one lookup and answers with its own identity', async () => {
      const { status, body } = await callSeo({ route: '/united-kingdom/greater-london' })
      expect(status).toBe(200)
      expect(body.type).toBe('region')
      expect(body.id).toBe(region.london)
      expect(body.route).toBe('/united-kingdom/greater-london')
      if (body.type !== 'region') throw new Error('expected a region')
      expect(body.content.name).toBe('Greater London')
      expect(body.content.level).toBe('city')
    })

    // The claim the ticket cares about most: the canonical is READ, not rebuilt.
    // A second implementation would be free to disagree with #640's.
    it('returns the region’s own webUrl, byte-identical', async () => {
      const { body } = await callSeo({ route: '/united-kingdom/greater-london' })
      const doc = await readRegion(region.london)
      expect(doc.webUrl).toBe(`https://${OWNER_DOMAIN}${OWNER_MOUNT}/united-kingdom/greater-london`)
      expect(body.canonical).toBe(doc.webUrl)
    })

    it('falls back to the We Meditate surface where no client owns the subtree', async () => {
      const { body } = await callSeo({ route: '/france' })
      expect(body.canonical).toBe(
        `${serverEnv.WEMEDITATE_WEB_URL}${serverEnv.WEMEDITATE_ATLAS_BASE_PATH}/france`,
      )
    })

    // Every rung resolves its own canonical, because ownership is per-subtree.
    // Asserting against each ancestor's own `webUrl` is what stops the two
    // composing the same URL two different ways.
    it('gives each breadcrumb rung that ancestor’s own webUrl', async () => {
      const { body } = await callSeo({ route: '/united-kingdom/greater-london/meeting-hall' })
      expect(body.breadcrumbs.map((rung) => rung.name)).toEqual([
        'United Kingdom',
        'Greater London',
        'Meeting Hall',
      ])
      for (const rung of body.breadcrumbs) {
        const doc = await readRegion(
          rung.name === 'United Kingdom'
            ? region.uk
            : rung.name === 'Greater London'
              ? region.london
              : region.hall,
        )
        expect(rung.url, `breadcrumb ${rung.name}`).toBe(doc.webUrl)
        expect(rung.route).toBe(doc.webPath)
      }
    })

    // Events attach to a city *or* a venue beneath it. A city page that listed
    // only its own would silently hide every class held at a shared venue.
    it('lists classes from the whole subtree, not just the region itself', async () => {
      const { body } = await callSeo({ route: '/united-kingdom/greater-london' })
      if (body.type !== 'region') throw new Error('expected a region')
      expect(body.content.events.map((card) => card.title).sort()).toEqual([
        'City Meditation',
        'Venue Meditation',
      ])
      expect(body.content.eventCount).toBe(2)
    })

    it('never lists an unpublished class', async () => {
      const { body } = await callSeo({ route: '/united-kingdom' })
      if (body.type !== 'region') throw new Error('expected a region')
      expect(body.content.events.map((card) => card.title)).not.toContain('Unpublished Meditation')
    })

    it('links each listed class by its own canonical', async () => {
      const { body } = await callSeo({ route: '/united-kingdom/greater-london' })
      if (body.type !== 'region') throw new Error('expected a region')
      const card = body.content.events.find((row) => row.title === 'Venue Meditation')!
      const doc = await readEvent(event.venue)
      expect(card.url).toBe(doc.webUrl)
      expect(card.route).toBe(doc.webPath)
    })

    // The bug this replaced: `where['breadcrumbs.url'][equals]` matches when ANY
    // breadcrumb element matches, so a city route resolved to a venue two levels
    // beneath it. The slug is the unique key. The trail is not.
    it('resolves the region the route names, not a descendant that shares its trail', async () => {
      const { body } = await callSeo({ route: '/united-kingdom/greater-london' })
      expect(body.id).toBe(region.london)
      expect(body.id).not.toBe(region.hall)
    })

    // Ancestry is the part of a URL that goes stale. A 404 here would drop every
    // inbound link into a restructured subtree. Instead the answer carries the
    // corrected route, which a host can redirect to.
    it('still resolves a region whose ancestry in the URL is wrong', async () => {
      const doc = await readRegion(region.london)
      const { status, body } = await callSeo({ route: '/legacy/chain/greater-london' })
      expect(status).toBe(200)
      expect(body.id).toBe(region.london)
      expect(body.route).toBe(doc.webPath)
      expect(body.canonical).toBe(doc.webUrl)
    })

    it('leaves a region with no description of its own rather than inventing one', async () => {
      const { body } = await callSeo({ route: '/united-kingdom' })
      expect(body.description).toBeNull()
      expect(body.openGraph['og:description']).toBeUndefined()
    })

    // The parser composes a decoded segment and `slugify` composed the stored
    // slug, so the two spellings of one word meet. The widget and We Meditate
    // resolve the decomposed form; this endpoint answering nothing where they
    // answer a region is what makes a canonical describe a document its own page
    // does not (#1274). The matrix of spellings is the unit spec's.
    it('resolves a decomposed (NFD) slug to the same region as its composed spelling', async () => {
      // The fixture's own assumption, asserted rather than trusted: Payload runs
      // a posted slug through `slugify` on create.
      expect((await readRegion(region.trier)).slug).toBe('universit\u00e4t-trier')

      const composed = await callSeo({ route: '/france/sandbox-city/universit\u00e4t-trier' })
      const decomposed = await callSeo({ route: '/france/sandbox-city/universita\u0308t-trier' })

      expect(composed.status).toBe(200)
      expect(composed.body.id).toBe(region.trier)
      expect(decomposed.status).toBe(200)
      expect(decomposed.body.id).toBe(region.trier)
      expect(decomposed.body.canonical).toBe(composed.body.canonical)
    })

    // A breadcrumb rung is built from the region's id rather than read off it,
    // and must still be the URL the region's own canonical is: percent-encoded.
    it('links a native-letter breadcrumb rung at its encoded canonical', async () => {
      const { body } = await callSeo({ route: '/france/sandbox-city/universität-trier' })

      expect(body.canonical).toContain('universit%C3%A4t-trier')
      expect(body.breadcrumbs.at(-1)?.url).toBe(body.canonical)
    })

    // The read side composing is only half of it. `generateSlug` is off for
    // regions, so an update posting a slug stores the bytes as typed — and a
    // decomposed one would be reachable by no spelling the parser can produce,
    // while the sitemap went on advertising its `webPath`.
    it('stores a decomposed slug composed, so the column and the parser agree', async () => {
      const updated = await payload.update({
        collection: 'regions',
        id: region.trier,
        overrideAccess: true,
        data: { slug: 'universita\u0308t-trier' } as never,
      })

      expect(updated.slug).toBe('universit\u00e4t-trier')
      // The published route carries the composed spelling too, so the sitemap
      // and this endpoint cannot disagree about the same region.
      expect(updated.webPath).toBe('/france/sandbox-city/universit\u00e4t-trier')
      expect((await callSeo({ route: updated.webPath! })).body.id).toBe(region.trier)
    })

    // The compose runs at `beforeValidate`, ahead of the slug's own uniqueness
    // `validate`, so a decomposed paste of a slug already taken is refused with
    // the 400 that check exists to give rather than the UNIQUE index's 500.
    it('refuses a decomposed slug that composes onto one already taken, as a 400', async () => {
      const neighbour = await createRegion({
        name: 'Trier Nachbar',
        slug: 'trier-nachbar',
        level: 'venue',
        parent: region.sandbox,
      })

      await expect(
        payload.update({
          collection: 'regions',
          id: neighbour,
          overrideAccess: true,
          data: { slug: 'universita\u0308t-trier' } as never,
        }),
      ).rejects.toMatchObject({
        status: 400,
        data: { errors: [{ path: 'slug', message: expect.stringContaining('already in use') }] },
      })

      expect((await readRegion(neighbour)).slug).toBe('trier-nachbar')
    })
  })

  describe('event routes', () => {
    it('resolves an event route and returns the event’s own webUrl', async () => {
      const doc = await readEvent(event.city)
      const { status, body } = await callSeo({ route: doc.webPath! })
      expect(status).toBe(200)
      expect(body.type).toBe('event')
      expect(body.id).toBe(event.city)
      expect(body.canonical).toBe(doc.webUrl)
      if (body.type !== 'event') throw new Error('expected an event')
      expect(body.content.title).toBe('City Meditation')
      expect(body.content.schedule.oneLine).toContain('Every week on Monday')
    })

    // The region prefix is ancestry, not identity — the widget resolves an event
    // by id alone, and this has to agree with it or a stale link renders one
    // page's content under another page's canonical.
    it('resolves by id despite a wrong prefix, and answers with the corrected route', async () => {
      const doc = await readEvent(event.city)
      const { status, body } = await callSeo({ route: `/some/legacy/chain/${event.city}` })
      expect(status).toBe(200)
      expect(body.id).toBe(event.city)
      expect(body.route).toBe(doc.webPath)
      expect(body.canonical).toBe(doc.webUrl)
    })

    it('steps over a trailing view segment — the documented registration-embed route', async () => {
      const { status, body } = await callSeo({ route: `/${event.city}/register` })
      expect(status).toBe(200)
      expect(body.id).toBe(event.city)
    })

    // `images` is a relationship whose `url` is itself a virtual field, and the
    // read that populates it runs under the caller's own access — so "og:image
    // is absent" would be a silent failure rather than an error. Assert the
    // whole chain once.
    it('populates og:image from the class’s first image', async () => {
      const image = await testData.createMediaImage(payload, { alt: 'Meditation hall' })
      const id = await createEvent({
        title: 'Illustrated Meditation',
        region: region.sandbox,
        images: [image.id],
      })
      const { body } = await callSeo({ route: `/${id}` })
      if (body.type !== 'event') throw new Error('expected an event')

      expect(body.content.images).toHaveLength(1)
      expect(body.content.images[0].url).toBe(image.url)
      expect(body.openGraph['og:image']).toBe(image.url)
      expect(body.openGraph['og:image:alt']).toBe('Meditation hall')
    })

    // The lead photo is what a social card unfurls, and `images` is an ordered
    // field — so the editor's order has to survive the read. It is not free:
    // the images are fetched with `id in (…)`, which returns rows in database
    // order, and only Payload's own `depth: 1` populate preserves the field's.
    //
    // **Both directions are asserted deliberately.** Whatever the database
    // happens to order by, one of the two cases must disagree with it — so this
    // cannot pass vacuously the way a single fixed ordering can. The first
    // version of this test did exactly that: it stayed green with the
    // reordering deleted.
    it.each([
      ['ascending', (low: number, high: number) => [low, high]],
      ['descending', (low: number, high: number) => [high, low]],
    ])(
      'keeps the editor’s image order (%s), so og:image is the lead photo',
      async (label, order) => {
        const alpha = await testData.createMediaImage(payload, { alt: `Alpha ${label}` })
        const beta = await testData.createMediaImage(payload, { alt: `Beta ${label}` })
        expect(beta.id).toBeGreaterThan(alpha.id)

        const chosen = order(alpha.id, beta.id)
        const id = await createEvent({
          title: `Two-Photo Meditation ${label}`,
          region: region.sandbox,
          images: chosen,
        })

        const { body } = await callSeo({ route: `/${id}` })
        if (body.type !== 'event') throw new Error('expected an event')
        const expected = chosen.map((imageId) => (imageId === alpha.id ? alpha.url : beta.url))
        expect(body.content.images.map((image) => image.url)).toEqual(expected)
        expect(body.openGraph['og:image']).toBe(expected[0])
      },
    )

    it('closes the breadcrumb trail with the event itself', async () => {
      const doc = await readEvent(event.city)
      const { body } = await callSeo({ route: doc.webPath! })
      expect(body.breadcrumbs.map((rung) => rung.name)).toEqual([
        'United Kingdom',
        'Greater London',
        'City Meditation',
      ])
      expect(body.breadcrumbs.at(-1)?.url).toBe(doc.webUrl)
    })
  })

  describe('routes that resolve to nothing', () => {
    it.each([
      ['an unknown region slug', '/atlantis'],
      ['an event id that does not exist', '/99999'],
    ])('answers 404 for %s', async (_label, route) => {
      const { status, body } = await callSeo({ route })
      expect(status).toBe(404)
      expect(body.errors?.[0]?.message).toContain('does not name')
    })

    // "Names nothing" and "is not a route" are different answers (#739): the
    // first is now the landing page, the second is still a refusal. Without
    // these, widening the parse to admit the root could quietly swallow a
    // malformed URL and answer it with a real page.
    it.each([
      ['a route carrying a query string', '/?utm_source=newsletter'],
      ['a route carrying a fragment', '/#top'],
      ['a route past the segment cap', `/${Array.from({ length: 13 }, () => 'search').join('/')}`],
    ])('answers 404 for %s', async (_label, route) => {
      const { status, body } = await callSeo({ route })
      expect(status).toBe(404)
      expect(body.errors?.[0]?.message).toContain('not a valid atlas route')
    })

    // The query schema's own bounds answer before the parser ever sees the
    // string, so these two are 400s rather than 404s — "you sent something
    // malformed", not "there is no such page". Asserted so widening the parse
    // cannot quietly turn either into a root route.
    it.each([
      ['an empty route', ''],
      ['a route past the length ceiling', `/${'a'.repeat(600)}`],
    ])('answers 400 for %s, on the schema and before parsing', async (_label, route) => {
      expect((await callSeo({ route })).status).toBe(400)
    })

    it('answers 404 for an unpublished event, the same as for a missing one', async () => {
      // A draft has no public page, so "not published" and "not there" are the
      // same answer to a caller — and neither is a 500.
      expect((await callSeo({ route: `/${event.draft}` })).status).toBe(404)
    })
  })

  describe('the head payload', () => {
    // An unconfigured `availableLocales` answers English alone (#705), not the
    // launch set the deleted `ATLAS_DEFAULT_LOCALES` used to supply. That is
    // the point of the change: a wider fallback would promise a crawler pages
    // in nine languages before an operator said any of them were translated.
    it('emits English plus an x-default pointing at the canonical, unconfigured', async () => {
      const { body } = await callSeo({ route: '/united-kingdom' })
      expect(body.alternates.map((row) => row.hreflang)).toEqual(['en', 'x-default'])
      // The owner's primary page speaks English, so both rows are that page.
      expect(body.alternates).toEqual([
        { hreflang: 'en', href: body.canonical },
        { hreflang: 'x-default', href: body.canonical },
      ])
    })

    // Isolated: these mutate a global every other case reads, so the set is
    // restored afterwards rather than left for whatever runs next to inherit.
    describe('operator-configured locales', () => {
      // `availableLocales` is a `hasMany` select of bare locale codes (#705),
      // replacing the `{ code }` array `languages` used to store.
      //
      // `en` stays required, which is why every set below includes it. The
      // unconfigured-column fallback is
      // covered in `tests/unit/available-locales.spec.ts`, against the pure
      // reader.
      const setLocales = (locales: string[]) =>
        payload.updateGlobal({
          slug: 'sy-atlas-config',
          data: { availableLocales: locales } as never,
          overrideAccess: true,
        })

      afterAll(async () => {
        await setLocales(['en'])
      })

      // The whole point of moving the list onto the global: an operator turning a
      // language off has to stop us telling crawlers that language has a page.
      // On the world list, which is listed in every enabled language.
      it('takes its hreflang set from the sy-atlas-config global, live', async () => {
        await setLocales(['en', 'fr', 'nl'])
        const narrowed = await callSeo({ route: '/' })
        expect(narrowed.body.alternates.map((row) => row.hreflang)).toEqual([
          'en',
          'fr',
          'nl',
          'x-default',
        ])

        await setLocales(['en', 'fr', 'nl', 'de'])
        const widened = await callSeo({ route: '/' })
        expect(widened.body.alternates.map((row) => row.hreflang)).toEqual([
          'en',
          'fr',
          'nl',
          'de',
          'x-default',
        ])
      })
    })

    // #1417: no class there is in French, so the French page is the English one over again.
    it('names the English page as canonical in a language no class is offered in', async () => {
      const route = '/united-kingdom/greater-london'
      const fr = await callSeo({ route, locale: 'fr' })
      expect(fr.body.canonical).toBe(`https://${OWNER_DOMAIN}${OWNER_MOUNT}${route}`)
      expect(fr.body.locale).toBe('fr')
      expect(fr.body.openGraph['og:locale']).toBe('fr')
    })

    it('serves JSON-LD that parses, with the region and its trail in one graph', async () => {
      const { body } = await callSeo({ route: '/united-kingdom/greater-london' })
      const graph = JSON.parse(body.jsonLd) as { '@graph': { '@type': string }[] }
      expect(graph['@graph'].map((node) => node['@type'])).toEqual([
        'City',
        'BreadcrumbList',
        'ItemList',
      ])
    })

    it('sets the public read cache headers', async () => {
      const { headers } = await callSeo({ route: '/united-kingdom' })
      expect(headers.get('Cache-Control')).toContain('s-maxage=300')
    })
  })

  // A count assertion rather than a timing one: the whole endpoint leans on the
  // per-request memoization in regionTree/regionOwners, and losing it would show
  // up as one extra `clients` read per breadcrumb rung — slower, still correct,
  // and invisible to every other test here.
  describe('query budget', () => {
    const countFinds = async <T>(operation: () => Promise<T>): Promise<Record<string, number>> => {
      const counts: Record<string, number> = {}
      const original = payload.find.bind(payload)
      const spy = vi.spyOn(payload, 'find').mockImplementation(((args: never) => {
        const slug = String((args as { collection: string }).collection)
        counts[slug] = (counts[slug] ?? 0) + 1
        return original(args)
      }) as typeof payload.find)
      try {
        await operation()
      } finally {
        spy.mockRestore()
      }
      return counts
    }

    it('costs one regions read and one clients read for an event route', async () => {
      const doc = await readEvent(event.venue)
      // A venue's trail is three rungs deep, so an unmemoized ownership walk
      // would be three `clients` reads rather than one — and a `depth: 1` event
      // read would add a second `regions` read to populate a relationship this
      // handler reduces to an id.
      expect(doc.webPath!.split('/').filter(Boolean)).toHaveLength(4)
      const counts = await countFinds(() => callSeo({ route: doc.webPath! }))
      expect(counts).toEqual({ regions: 1, clients: 1 })
    })

    // The common case: most classes have no photos, so they should pay nothing
    // for the images the endpoint is willing to serve.
    it('reads images only when the class actually has some', async () => {
      const image = await testData.createMediaImage(payload, { alt: 'Hall' })
      const withPhoto = await createEvent({
        title: 'Photographed Meditation',
        region: region.sandbox,
        images: [image.id],
      })
      const without = await readEvent(event.city)

      expect(await countFinds(() => callSeo({ route: without.webPath! }))).not.toHaveProperty(
        'images',
      )
      expect(await countFinds(() => callSeo({ route: `/${withPhoto}` }))).toMatchObject({
        images: 1,
      })
    })

    // The listing holds the languages too, unless it was capped (#1417).
    it('adds exactly one events read for a region route', async () => {
      const counts = await countFinds(() => callSeo({ route: '/united-kingdom' }))
      expect(counts).toEqual({ regions: 2, clients: 1, events: 1 })
    })
  })

  /**
   * The atlas root (#739) — `/` and every bare view route.
   *
   * These are the routes most hosts mount, so before this the one page a host
   * links from its own nav was the only page with no metadata of its own. The
   * copy is seeded on `sy-atlas-translations`, which is why this
   * block writes that global first.
   */
  describe('the atlas root', () => {
    const EN_TITLE = 'Free Meditation Classes'
    const EN_DESCRIPTION = 'Find a free weekly meditation class near you, taught by volunteers.'
    const FR_TITLE = 'Cours de méditation gratuits'
    /** The machine translation of a root string, the layer beneath any override. */
    const machine = (locale: string, key: 'root_description' | 'root_title') =>
      machineFileFor('sy-atlas-translations', locale)!.strings[`seo.${key}`] as string

    const publishRootCopy = (
      locale: 'de' | 'en' | 'fr',
      data: { common?: { chrome?: Record<string, string> }; seo?: Record<string, string> },
    ) =>
      payload.updateGlobal({
        slug: 'sy-atlas-translations',
        locale,
        publishSpecificLocale: locale,
        data: { ...data, _status: 'published' } as never,
        overrideAccess: true,
      })

    beforeAll(async () => {
      await publishRootCopy('en', {
        seo: { root_title: EN_TITLE, root_description: EN_DESCRIPTION },
      })
      // French gets a title and deliberately no description, so its description
      // is the machine translation.
      await publishRootCopy('fr', { seo: { root_title: FR_TITLE } })
      // German is published with no landing copy of its own.
      //
      // ⚠ `seo: {}` is load-bearing. `publishSpecificLocale` publishes the
      // draft as that locale READS, and a draft read falls back to English, so
      // omitting `seo` here writes the English landing copy into the German
      // column and the fixture stops representing an unwritten locale.
      await publishRootCopy('de', { seo: {} })
    })

    it('answers the root with a title, a description and a canonical', async () => {
      const { status, body } = await callSeo({ route: '/' })
      expect(status).toBe(200)
      expect(body.type).toBe('root')
      expect(body.id).toBeNull()
      expect(body.title).toBe(EN_TITLE)
      expect(body.description).toBe(EN_DESCRIPTION)
      expect(body.canonical).toBeTruthy()
      expect(body.breadcrumbs).toEqual([])
    })

    // A view of the root is still the root, so a host that mounts the widget at
    // `/search` must get the same document — and the same canonical — as one
    // that mounts it at `/`.
    it.each(['/search', '/calendar', '/filters', '/online', '/share', '/add'])(
      'answers %s with the same document as the root',
      async (route) => {
        const [root, view] = await Promise.all([callSeo({ route: '/' }), callSeo({ route })])
        expect(view.status).toBe(200)
        expect(view.body).toEqual(root.body)
        expect(view.body.route).toBe('/')
      },
    )

    it('renders the copy of the locale asked for', async () => {
      const { body } = await callSeo({ route: '/', locale: 'fr' })
      expect(body.title).toBe(FR_TITLE)
      expect(body.openGraph['og:locale']).toBe('fr')
    })

    // The rule #646 set for regions, kept here: untranslated English in a
    // Dutch site's <head> is worse than no sentence at all. The endpoint reads
    // with `english: false`, so a locale without an editor's copy gets its
    // machine translation and never the English sentence.
    it('serves the machine description in a locale with none of its own, never English', async () => {
      const { body } = await callSeo({ route: '/', locale: 'fr' })
      expect(body.description).toBe(machine('fr', 'root_description'))
      expect(body.openGraph['og:description']).toBe(machine('fr', 'root_description'))
      expect(body.description).not.toBe(EN_DESCRIPTION)
      expect(body.title).not.toBe(EN_TITLE)
    })

    it('serves a locale’s machine landing copy where no editor wrote any', async () => {
      const { body } = await callSeo({ route: '/', locale: 'de' })
      expect(body.title).toBe(machine('de', 'root_title'))
      expect(body.description).toBe(machine('de', 'root_description'))
    })

    // Not even published: an unpublished locale releases no override, and the
    // machine layer still answers.
    it('serves machine copy in a locale nobody has published', async () => {
      const { body } = await callSeo({ route: '/', locale: 'nl' })
      expect(body.title).toBe(machine('nl', 'root_title'))
      expect(body.description).toBe(machine('nl', 'root_description'))
    })

    it('carries the same hreflang cluster a region gets, with no `?locale=` copies', async () => {
      const { body } = await callSeo({ route: '/' })
      expect(body.alternates.at(-1)).toEqual({ hreflang: 'x-default', href: body.canonical })
      for (const row of body.alternates) expect(row.href).not.toContain('locale=')
    })

    it('publishes JSON-LD that parses and needs no second escape', async () => {
      const { body } = await callSeo({ route: '/' })
      const graph = JSON.parse(body.jsonLd) as { '@graph': { '@type': string; url?: string }[] }
      expect(graph['@graph'][0]['@type']).toBe('WebSite')
      expect(graph['@graph'][0].url).toBe(body.canonical)
      expect(body.jsonLd).not.toContain('<')
    })

    // The canonical is the caller's own verified embed page, read off the
    // `clients` row rather than off whatever auth attached to the request.
    it('publishes the calling client’s own mount page, with no route appended', async () => {
      const { body } = await callSeo({ route: '/' }, owner)
      expect(body.canonical).toBe(`https://${OWNER_DOMAIN}${OWNER_MOUNT}`)
    })

    // A caller that owns no canonical falls through to the We Meditate
    // surface, exactly as a region nothing claims does — one rule for "what
    // URL do we publish when this host cannot publish one".
    it('falls back to the We Meditate surface for a client that owns nothing', async () => {
      const { body } = await callSeo({ route: '/' })
      expect(body.canonical).toBe(
        `${serverEnv.WEMEDITATE_WEB_URL}${serverEnv.WEMEDITATE_ATLAS_BASE_PATH}`,
      )
    })
  })

  // #1384
  describe('the home view', () => {
    const MOUNT = `https://${OWNER_DOMAIN}${OWNER_MOUNT}`

    it('answers `/` as the home region, canonical the mount page', async () => {
      const { body } = await callSeo({ route: '/' }, owner)
      expect(body.type).toBe('region')
      expect(body.id).toBe(region.uk)
      expect(body.canonical).toBe(MOUNT)
    })

    it('gives `/{home}` the same canonical', async () => {
      const { body } = await callSeo({ route: '/united-kingdom' }, owner)
      expect(body.id).toBe(region.uk)
      expect(body.canonical).toBe(MOUNT)
    })

    it('keeps a child under the mount, and the home rung of its trail at the mount', async () => {
      const { body } = await callSeo({ route: '/united-kingdom/greater-london' }, owner)
      expect(body.canonical).toBe(`${MOUNT}/united-kingdom/greater-london`)
      expect(body.breadcrumbs[0].url).toBe(MOUNT)
    })

    it('answers `/world` as the root document, canonical `{mount}/world`', async () => {
      const { body } = await callSeo({ route: '/world' }, owner)
      expect(body.type).toBe('root')
      expect(body.route).toBe('/world')
      expect(body.canonical).toBe(`${MOUNT}/world`)
    })

    // sydevs/SahajAtlasWordpress#117
    it('answers the home view the host sends as the page, ahead of the stored one', async () => {
      const LONDON = '/united-kingdom/greater-london'
      const root = await callSeo({ route: '/', home: LONDON }, owner)
      expect(root.body.id).toBe(region.london)
      expect(root.body.canonical).toBe(MOUNT)
      expect((await callSeo({ route: LONDON, home: LONDON }, owner)).body.canonical).toBe(MOUNT)
      expect(
        (await callSeo({ route: '/united-kingdom', home: LONDON }, owner)).body.canonical,
      ).toBe(`${MOUNT}/united-kingdom`)
      expect((await callSeo({ route: '/world', home: LONDON }, owner)).body.type).toBe('root')
    })

    it("ignores a sent home view that is not a route, and another service's", async () => {
      expect((await callSeo({ route: '/', home: 'london' }, owner)).body.id).toBe(region.uk)
      const LONDON = '/united-kingdom/greater-london'
      expect((await callSeo({ route: LONDON, home: LONDON })).body.canonical).toBe(
        `${MOUNT}${LONDON}`,
      )
    })

    it('reads an empty sent home view as none, over the stored one', async () => {
      const LONDON = '/united-kingdom/greater-london'
      const storeHome = (home: string | null) =>
        payload.update({
          collection: 'clients',
          id: owner!.id,
          data: {
            canonical: {
              pages: {
                [OWNER_KEY]: {
                  ...OWNER_PAGE,
                  verified: { ...OWNER_PAGE.verified, home },
                },
              },
            },
          } as never,
          overrideAccess: true,
        })
      await storeHome(LONDON)
      try {
        expect((await callSeo({ route: '/' }, owner)).body.id).toBe(region.london)
        const cleared = await callSeo({ route: '/', home: '' }, owner)
        expect(cleared.body.id).toBe(region.uk)
        expect(cleared.body.canonical).toBe(MOUNT)
        expect((await callSeo({ route: LONDON, home: '' }, owner)).body.canonical).toBe(
          `${MOUNT}${LONDON}`,
        )
      } finally {
        await storeHome(null)
      }
    })

    it('leaves the bare page on the world list when its home view names nothing', async () => {
      const root = await callSeo({ route: '/', home: '/no-such-place' }, owner)
      expect(root.body.type).toBe('root')
      expect(root.body.route).toBe('/')
      expect(root.body.canonical).toBe(MOUNT)
    })

    it('answers a caller with no home region exactly as before, for `/` and `/world`', async () => {
      const root = await callSeo({ route: '/' })
      const world = await callSeo({ route: '/world' })
      expect(root.body.type).toBe('root')
      expect(world.body).toEqual(root.body)
    })

    it('answers the fallback client as the root, and speaks for a region nobody claims', async () => {
      // This one owns the remainder and no region of its own, so it has no
      // home view to answer. Nothing exempts the fallback from the home rule:
      // one that does claim a region gets the mount page like any other client,
      // which `atlas-sitemap.int.spec.ts` covers. A worldwide service may own
      // only once the config names it, so it is created, named, then verified.
      const DOMAIN = 'atlas-fallback.example.org'
      const doc = await testData.createClient(payload, managerId, {
        label: 'Fallback Atlas Client',
        roles: ['sahaj-atlas-client'],
        site: { domain: DOMAIN, page: '/atlas' },
        enabled: true,
      } as never)
      const fallback = {
        id: doc.id,
        collection: 'clients',
        enabled: true,
        roles: ['sahaj-atlas-client'],
      }
      const setFallback = (id: number | null) =>
        payload.updateGlobal({
          slug: 'sy-atlas-config',
          // `availableLocales` is required, so a partial update must carry it.
          data: { canonicalFallbackClient: id, availableLocales: ['en'] } as never,
          overrideAccess: true,
        })

      await setFallback(doc.id)
      try {
        await payload.update({
          collection: 'clients',
          id: doc.id,
          data: {
            canonical: {
              owned: true,
              pages: {
                [`https://${DOMAIN}/atlas`]: {
                  verified: {
                    domain: DOMAIN,
                    mount: '/atlas',
                    widgetVersion: 2,
                    at: '2026-08-18T00:00:00.000Z',
                  },
                  failureCount: 0,
                  attempts: [],
                  routingProbe: {
                    at: '2026-08-18T00:00:00.000Z',
                    verdict: 'path',
                    failedAttempts: 0,
                  },
                },
              },
            },
          } as never,
          overrideAccess: true,
        })

        const root = await callSeo({ route: '/' }, fallback)
        expect(root.body.type).toBe('root')
        expect(root.body.canonical).toBe(`https://${DOMAIN}/atlas`)
        expect((await callSeo({ route: '/world' }, fallback)).body).toEqual(root.body)
        expect((await callSeo({ route: '/france' }, fallback)).body.canonical).toBe(
          `https://${DOMAIN}/atlas/france`,
        )
        // A home view it sends moves its page too, on a region it speaks for as the fallback.
        expect(
          (await callSeo({ route: '/france', home: '/france' }, fallback)).body.canonical,
        ).toBe(`https://${DOMAIN}/atlas`)
      } finally {
        await setFallback(null)
      }
    })

    it('refuses a reserved route word as a region slug, `world` among them', async () => {
      for (const slug of ['world', 'online', 'World']) {
        await expect(createRegion({ name: 'Taken', slug, level: 'country' })).rejects.toThrow()
      }
    })

    it('leaves a region whose stored slug predates the word saveable, until its slug changes', async () => {
      const old = await payload.db.create({
        collection: 'regions',
        data: {
          name: 'Old Preview',
          slug: 'preview',
          level: 'country',
          mapboxId: 'seo-old',
        } as never,
      })
      await expect(
        payload.update({ collection: 'regions', id: old.id, data: { name: 'Renamed' } }),
      ).resolves.toMatchObject({ name: 'Renamed' })
      await expect(
        payload.update({ collection: 'regions', id: old.id, data: { slug: 'events' } }),
      ).rejects.toThrow()
      await payload.delete({ collection: 'regions', id: old.id })
    })
  })

  // End-to-end version of the unit escaping tests: the value comes out of the
  // database and through the whole handler, since that is the path a hostile
  // string would actually take into somebody else's page.
  // sydevs/SahajAtlasWeb#667
  describe('pages in other languages', () => {
    const FR_PAGE = `https://${OWNER_DOMAIN}/fr/carte`
    const LONDON = '/united-kingdom/greater-london'
    let offered: number

    /**
     * The owner's pages beside its atlas address, whose own record is re-sent every time: one
     * store now holds both, so replacing the column without it would take the region away.
     */
    const setOwnerPages = (pages: Record<string, unknown> | null) =>
      payload.update({
        collection: 'clients',
        id: owner!.id,
        data: {
          canonical: {
            pages: { [OWNER_KEY]: OWNER_PAGE, ...pages },
          },
        } as never,
        overrideAccess: true,
      })
    const setLocales = (locales: string[]) =>
      payload.updateGlobal({
        slug: 'sy-atlas-config',
        data: { availableLocales: locales } as never,
        overrideAccess: true,
      })

    beforeAll(async () => {
      await setLocales(['en', 'fr', 'de'])
      // A route is listed in the languages its classes are offered in.
      offered = await createEvent({
        title: 'Trilingual Meditation',
        region: region.hall,
        languages: ['en', 'fr', 'de'],
      })
      await setOwnerPages({
        [FR_PAGE]: {
          verified: {
            domain: OWNER_DOMAIN,
            mount: '/fr/carte',
            at: '2026-12-01T00:00:00.000Z',
            locale: 'fr',
            base: '/fr/carte',
            home: LONDON,
          },
          failureCount: 0,
          attempts: [],
          routingProbe: { at: '2026-12-01T00:00:00.000Z', verdict: 'path', failedAttempts: 0 },
        },
      })
    })

    afterAll(async () => {
      await payload.delete({ collection: 'events', id: offered, overrideAccess: true })
      await setOwnerPages(null)
      await setLocales(['en'])
    })

    it("puts each language on the owner's page in it, else We Meditate's", async () => {
      const route = '/united-kingdom/greater-london/meeting-hall'
      const { body } = await callSeo({ route, locale: 'fr' })
      const primary = `https://${OWNER_DOMAIN}${OWNER_MOUNT}${route}`
      expect(body.canonical).toBe(`${FR_PAGE}${route}`)
      expect(body.alternates).toEqual([
        { hreflang: 'en', href: primary },
        { hreflang: 'fr', href: `${FR_PAGE}${route}` },
        {
          hreflang: 'de',
          href: `${serverEnv.WEMEDITATE_WEB_URL}/de${serverEnv.WEMEDITATE_ATLAS_BASE_PATH}${route}`,
        },
        { hreflang: 'x-default', href: primary },
      ])
    })

    it('reads every class for the languages of a place whose listing was capped', async () => {
      const original = payload.find.bind(payload)
      const spy = vi
        .spyOn(payload, 'find')
        .mockImplementation(((args: { limit?: number }) =>
          original({ ...args, ...(args.limit === 50 && { limit: 1 }) } as never)) as never)
      try {
        const { body } = await callSeo({ route: LONDON })
        expect(body.content).toMatchObject({ events: [{ title: expect.any(String) }] })
        expect(body.alternates.map(({ hreflang }) => hreflang)).toEqual([
          'en',
          'fr',
          'de',
          'x-default',
        ])
        // The one class listed is in English alone, so the languages came from the rest.
        expect(body.content).not.toMatchObject({ events: [{ id: offered }] })
      } finally {
        spy.mockRestore()
      }
    })

    it('keeps a class’s own breadcrumb in the reader’s language, unlike its canonical', async () => {
      const { webPath } = await readEvent(event.venue)
      const { body } = await callSeo({ route: webPath!, locale: 'fr' })
      expect(body.canonical).toBe(`https://${OWNER_DOMAIN}${OWNER_MOUNT}${webPath}`)
      expect(body.breadcrumbs.at(-1)?.url).toBe(`${FR_PAGE}${webPath}`)
    })

    it("answers the language page's own home view with the bare page", async () => {
      const { body } = await callSeo({ route: LONDON, locale: 'fr' })
      expect(body.canonical).toBe(FR_PAGE)
    })

    it('answers `/` with the home view of the page that asked', async () => {
      const fr = await callSeo({ route: '/', locale: 'fr', page: FR_PAGE }, owner)
      expect(fr.body.id).toBe(region.london)
      const primary = await callSeo(
        { route: '/', page: `https://${OWNER_DOMAIN}${OWNER_MOUNT}/` },
        owner,
      )
      expect(primary.body.id).toBe(region.uk)
    })

    it('moves only the page that sent a home view', async () => {
      const UK = '/united-kingdom'
      const fr = await callSeo({ route: UK, locale: 'fr', page: FR_PAGE, home: UK }, owner)
      expect(fr.body.canonical).toBe(FR_PAGE)
      expect(fr.body.alternates[0]).toEqual({
        hreflang: 'en',
        href: `https://${OWNER_DOMAIN}${OWNER_MOUNT}`,
      })
      const london = await callSeo({ route: LONDON, locale: 'fr', page: FR_PAGE, home: UK }, owner)
      expect(london.body.canonical).toBe(`${FR_PAGE}${LONDON}`)
    })

    it('reads a page it has no record of as none, never as an error', async () => {
      const { status, body } = await callSeo(
        { route: '/', page: `https://${OWNER_DOMAIN}/nowhere` },
        owner,
      )
      expect(status).toBe(200)
      expect(body.id).toBe(region.uk)
    })
  })

  describe('script-breakout safety', () => {
    it('leaves no `</script` in the JSON-LD for a class titled with one', async () => {
      const id = await createEvent({
        title: 'Meditation </script><script>alert(1)</script>',
        region: region.sandbox,
      })
      const { status, body } = await callSeo({ route: `/${id}` })

      expect(status).toBe(200)
      expect(body.jsonLd).not.toContain('</script')
      expect(body.jsonLd).not.toContain('<')
      // …and the title itself is untouched: this is an encoding change, so the
      // block still parses back to exactly what the manager typed.
      const graph = JSON.parse(body.jsonLd) as { '@graph': { name?: string }[] }
      expect(graph['@graph'][0].name).toBe('Meditation </script><script>alert(1)</script>')
    })
  })
})
