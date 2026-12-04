import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { atlasSeo } from '@/endpoints/atlas/seo'
import type { AtlasSeoResponse } from '@/endpoints/responseTypes'
import { serverEnv } from '@/lib/env'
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
 *   netherlands         ← owned by a Dutch-language client, routing `query`
 *
 * Ownership at the country level and a venue under a city are both
 * load-bearing: the first proves the canonical is read per document rather than
 * composed from one base, and the second proves a city's page lists classes
 * held at its venues. `sandbox-city` keeps the UK listing counts independent of
 * which cases have run, so nothing here depends on declaration order.
 *
 * `netherlands` exists for #1343: a service whose own language is not English
 * and whose canonical already carries `?atlas=`, which is where the
 * owner-language row and the `&` separator are both visible at once.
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

const NL_DOMAIN = 'sahajayoga.nl'
const NL_MOUNT = '/lessen/'

describe('atlasSeo endpoint', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let client: TestUser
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

  // `availableLocales` is a `hasMany` select of bare locale codes (#705),
  // replacing the `{ code }` array `languages` used to store.
  //
  // `skipAvailableLocalesCheck` is what makes this writable at all: the field
  // refuses a locale whose translations are not published, and this suite
  // publishes none. `en` stays required with the flag set, which is why every
  // set below includes it. The unconfigured-column fallback is covered in
  // `tests/unit/available-locales.spec.ts`, against the pure reader.
  //
  // ⚠ Every caller restores `['en']` in its own `afterAll`: this is a global
  // every other case reads.
  const setLocales = (locales: string[]) =>
    payload.updateGlobal({
      slug: 'sy-atlas-config',
      data: { availableLocales: locales } as never,
      context: { skipAvailableLocalesCheck: true },
      overrideAccess: true,
    })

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

    // The host/mount/routing a canonical is built from live in
    // `canonical.verification.verified` — job-written from what the CMS observed
    // on the live page — so both halves have to be set for a client to own
    // anything (#633's trust boundary, consumed by #640).
    await testData.createClient(payload, managerId, {
      label: 'UK Atlas Client',
      roles: ['sahaj-atlas-client'],
      region: region.uk,
      site: { domain: OWNER_DOMAIN, page: OWNER_MOUNT },
      canonical: {
        owned: true,
        verification: {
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
        },
      },
      enabled: true,
    } as never)

    region.netherlands = await createRegion({
      name: 'Netherlands',
      slug: 'netherlands',
      level: 'country',
    })

    // The same shape as the UK owner, differing in the two things #1343 turns
    // on: the service's own language, and a `query` routing verdict, whose
    // canonical ends `?atlas=` and so needs `&` to carry another parameter.
    await testData.createClient(payload, managerId, {
      label: 'NL Atlas Client',
      roles: ['sahaj-atlas-client'],
      region: region.netherlands,
      language: 'nl',
      site: { domain: NL_DOMAIN, page: NL_MOUNT },
      canonical: {
        owned: true,
        verification: {
          verified: {
            domain: NL_DOMAIN,
            mount: NL_MOUNT,
            widgetVersion: 2,
            at: '2026-08-18T00:00:00.000Z',
          },
          failureCount: 0,
          attempts: [],
          routingProbe: { at: '2026-08-18T00:00:00.000Z', verdict: 'query', failedAttempts: 0 },
        },
      },
      enabled: true,
    } as never)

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
      expect(body.alternates.at(-1)).toEqual({ hreflang: 'x-default', href: body.canonical })
      // The owning service publishes in English, so English IS the bare page —
      // a `?locale=en` row here would be a self-canonical duplicate of it
      // (#1343).
      expect(body.alternates[0]?.href).toBe(body.canonical)
    })

    // Isolated: these mutate a global every other case reads, so the set is
    // restored afterwards rather than left for whatever runs next to inherit.
    describe('operator-configured locales', () => {
      afterAll(async () => {
        await setLocales(['en'])
      })

      // The whole point of moving the list onto the global: an operator turning a
      // language off has to stop us telling crawlers that language has a page.
      it('takes its hreflang set from the sy-atlas-config global, live', async () => {
        await setLocales(['en', 'fr', 'nl'])
        const narrowed = await callSeo({ route: '/united-kingdom' })
        expect(narrowed.body.alternates.map((row) => row.hreflang)).toEqual([
          'en',
          'fr',
          'nl',
          'x-default',
        ])

        await setLocales(['en', 'fr', 'nl', 'de'])
        const widened = await callSeo({ route: '/united-kingdom' })
        expect(widened.body.alternates.map((row) => row.hreflang)).toEqual([
          'en',
          'fr',
          'nl',
          'de',
          'x-default',
        ])
      })
    })

    it('leaves the canonical alone for a `locale` with no `localeQuery` beside it', async () => {
      const en = await callSeo({ route: '/united-kingdom' })
      const fr = await callSeo({ route: '/united-kingdom', locale: 'fr' })
      expect(fr.body.canonical).toBe(en.body.canonical)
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

  /**
   * #1343 — each language the atlas offers is its own page, and its own
   * canonical. The shaping rule is unit-tested; what needs a database is where
   * the owner's language comes from, which is the same ownership walk the
   * canonical itself comes from.
   */
  describe('a canonical per language', () => {
    const NL_CANONICAL = `https://${NL_DOMAIN}${NL_MOUNT}?atlas=/netherlands`

    beforeAll(async () => {
      await setLocales(['en', 'nl', 'fr'])
    })

    afterAll(async () => {
      await setLocales(['en'])
    })

    // The owning service publishes in Dutch, so Dutch is the language the bare
    // URL serves and English is the one that moves to a parameter — the point
    // of reading `Clients.language` rather than assuming English.
    it('gives the owning service’s own language the bare canonical', async () => {
      const { body } = await callSeo({ route: '/netherlands' })
      expect(body.canonical).toBe(NL_CANONICAL)
      expect(body.alternates).toEqual([
        { hreflang: 'en', href: `${NL_CANONICAL}&locale=en` },
        { hreflang: 'nl', href: NL_CANONICAL },
        { hreflang: 'fr', href: `${NL_CANONICAL}&locale=fr` },
        { hreflang: 'x-default', href: NL_CANONICAL },
      ])
    })

    // The whole defect: every row of the cluster has to come back as its own
    // canonical when it is fetched as the page it names, or search engines
    // discard the annotations.
    it('answers every alternate as its own canonical, fetched as the page it names', async () => {
      const { body } = await callSeo({ route: '/netherlands' })
      expect(body.alternates.length).toBeGreaterThan(1)

      for (const row of body.alternates) {
        // A row at the bare URL is the bare page: asked for as itself, with no
        // flag. Every other row is a `?locale=` page, and says so.
        const page = await callSeo(
          row.href === body.canonical
            ? { route: '/netherlands' }
            : { route: '/netherlands', locale: row.hreflang, localeQuery: 'true' },
        )
        expect(page.body.canonical).toBe(row.href)
      }
    })

    it('agrees with itself across canonical, og:url and the JSON-LD url', async () => {
      const { body } = await callSeo({
        route: '/netherlands',
        locale: 'fr',
        localeQuery: 'true',
      })
      expect(body.canonical).toBe(`${NL_CANONICAL}&locale=fr`)
      expect(body.openGraph['og:url']).toBe(body.canonical)
      const graph = JSON.parse(body.jsonLd) as { '@graph': { url?: string }[] }
      expect(graph['@graph'][0].url).toBe(body.canonical)
    })

    // Every host built before the flag asks exactly this way, and its pages are
    // the bare ones. This is the back-compatibility guarantee.
    it('keeps the bare canonical for a caller that sends no flag', async () => {
      const { body } = await callSeo({ route: '/netherlands', locale: 'fr' })
      expect(body.canonical).toBe(NL_CANONICAL)
    })

    // The owner's language has no `?locale=` page — the bare URL is it.
    it('keeps the bare canonical for the owner’s own language, flag and all', async () => {
      const { body } = await callSeo({
        route: '/netherlands',
        locale: 'nl',
        localeQuery: 'true',
      })
      expect(body.canonical).toBe(NL_CANONICAL)
    })

    // The three document types share one rule, so each is checked once rather
    // than re-running the matrix the unit spec owns. The root and a bare view
    // of it are one page, so they answer alike.
    it.each([
      ['a region', '/united-kingdom'],
      ['a class', 'EVENT'],
      ['the root', '/'],
      ['a bare view route', '/search'],
    ])('names the `?locale=` page for %s', async (_label, route) => {
      const asked = route === 'EVENT' ? `/${event.city}` : route
      const bare = await callSeo({ route: asked, locale: 'fr' })
      const { body } = await callSeo({ route: asked, locale: 'fr', localeQuery: 'true' })
      expect(body.canonical).toBe(`${bare.body.canonical}?locale=fr`)
      expect(body.openGraph['og:url']).toBe(body.canonical)
    })

    it('refuses a localeQuery that is not a boolean', async () => {
      const { status } = await callSeo({ route: '/netherlands', localeQuery: 'perhaps' })
      expect(status).toBe(400)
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
    const DE_WIDGET_NAME = 'Kostenlose Meditationskurse'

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
      // French gets a title and deliberately no description, which is the case
      // the `description: null` rule exists for.
      await publishRootCopy('fr', { seo: { root_title: FR_TITLE } })
      // German gets no landing copy at all, only the widget's own name for
      // itself — the state every locale is in until an operator writes one.
      //
      // ⚠ `seo: {}` is load-bearing. `publishSpecificLocale` publishes the
      // draft as that locale READS, and a draft read falls back to English, so
      // omitting `seo` here writes the English landing copy into the German
      // column and the fixture stops representing an untranslated locale.
      await publishRootCopy('de', {
        common: { chrome: { widget_label: DE_WIDGET_NAME } },
        seo: {},
      })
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
    // Dutch site's <head> is worse than no sentence at all. The global's own
    // `clientEnglishFallback` hook would happily supply one, so this is also
    // what proves the endpoint reads around it.
    it('sends no description in a locale that has none, rather than the English one', async () => {
      const { body } = await callSeo({ route: '/', locale: 'fr' })
      expect(body.description).toBeNull()
      expect(body.openGraph['og:description']).toBeUndefined()
      expect(body.title).not.toBe(EN_TITLE)
    })

    // The reviewer's call on #769. `seo` ships empty in all ten locales and
    // `common` does not, so this — not the English title — is what a host
    // mounting the root actually gets today.
    it('names the atlas in the locale’s own words when no landing title exists', async () => {
      const { body } = await callSeo({ route: '/', locale: 'de' })
      expect(body.title).toBe(DE_WIDGET_NAME)
      expect(body.title).not.toBe(EN_TITLE)
      expect(body.description).toBeNull()
    })

    // `<title>` is mandatory markup, so it is the one field that does fall back
    // — a page a crawler cannot name is worse than one named in English. Dutch
    // carries neither string, which is the only state that reaches English.
    it('falls back to the English title in a locale with no copy at all', async () => {
      const { body } = await callSeo({ route: '/', locale: 'nl' })
      expect(body.title).toBe(EN_TITLE)
      expect(body.description).toBeNull()
    })

    // This caller owns nothing, so its canonical is the We Meditate surface and
    // the language that surface publishes in is English.
    it('carries the same hreflang cluster shape a region gets', async () => {
      const { body } = await callSeo({ route: '/' })
      expect(body.alternates.at(-1)).toEqual({ hreflang: 'x-default', href: body.canonical })
      expect(body.canonical).not.toContain('locale=')
      expect(body.alternates.find((row) => row.hreflang === 'en')?.href).toBe(body.canonical)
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
      const owner = await payload.find({
        collection: 'clients',
        where: { label: { equals: 'UK Atlas Client' } },
        limit: 1,
        depth: 0,
        overrideAccess: true,
      })
      const ownerUser = {
        id: owner.docs[0].id,
        collection: 'clients',
        enabled: true,
        roles: ['sahaj-atlas-client'],
      } as TestUser

      const { body } = await callSeo({ route: '/' }, ownerUser)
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

  // End-to-end version of the unit escaping tests: the value comes out of the
  // database and through the whole handler, since that is the path a hostile
  // string would actually take into somebody else's page.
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
