import type { Field, Payload } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { subtreeWhere, type TreeTableTab } from '@/components/admin/TreeTable/config'
import { serverEnv } from '@/lib/env'
import type { Manager, Region } from '@/payload-types'

import { createData, type FixtureOverrides } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

/**
 * Regions child tabs — Regions & Cities and Venues (`childrenVenues`) — match `breadcrumbs.doc`,
 * the denormalized nested-docs ancestor path, and not `parent`, so each must list every descendant
 * at its levels at any depth. The suite's tree hangs two region branches off countryA, proving
 * scoping (regionA must not see cityB) on top of recursion.
 */
describe('Regions child tabs: recursive descendants', () => {
  let payload: Payload
  let cleanup: (() => Promise<void>) | undefined

  let countryA: number
  let regionA: number
  let regionB: number
  let cityA: number
  let cityB: number
  let venueA: number
  let admin: Manager

  /** Ids from the Venues join, shape-agnostic (depth 0 ids or populated docs). */
  const venueIds = ({ childrenVenues }: Region): number[] =>
    (childrenVenues?.docs ?? []).map((entry) => (typeof entry === 'number' ? entry : entry.id))

  /**
   * What the Regions & Cities tab reads, as the manager reading it.
   *
   * The declaration is read off the booted config rather than restated, so this
   * asks the database exactly the question `TreeTableField` asks it.
   */
  const areasTab = (): TreeTableTab => {
    const find = (fields: Field[]): Field | undefined => {
      for (const field of fields) {
        if ('name' in field && field.name === 'areas') return field
        if ('fields' in field) {
          const found = find(field.fields)
          if (found) return found
        }
        if ('tabs' in field) {
          const found = find(field.tabs.flatMap((tab) => tab.fields))
          if (found) return found
        }
      }
    }
    const field = find(payload.collections.regions.config.fields)
    return (field?.admin?.custom ?? {}) as TreeTableTab
  }

  let tab: TreeTableTab

  const readAreas = async (id: number, locale: 'en' | 'cs' = 'en') => {
    const { docs } = await payload.find({
      collection: 'regions',
      depth: 0,
      locale,
      overrideAccess: false,
      pagination: false,
      select: { label: true, level: true, parent: true },
      sort: tab.sort,
      user: { ...admin, collection: 'managers' },
      where: subtreeWhere(tab, id),
    })
    return docs
  }
  const areaIds = async (id: number, locale?: 'en' | 'cs') =>
    (await readAreas(id, locale)).map((area) => area.id)

  const createRegion = async (data: FixtureOverrides<Region>): Promise<number> => {
    const region = await payload.create({
      collection: 'regions',
      overrideAccess: true,
      data: createData<'regions'>(data),
    })
    return region.id
  }

  const readRegion = (id: number, locale?: 'en' | 'cs'): Promise<Region> =>
    payload.findByID({ collection: 'regions', id, depth: 0, locale })

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    admin = env.adminUser
    tab = areasTab()

    countryA = await createRegion({ label: 'Country A', level: 'country', mapboxId: 'rd.countryA' })
    regionA = await createRegion({
      label: 'Region A',
      level: 'region',
      mapboxId: 'rd.regionA',
      parent: countryA,
    })
    regionB = await createRegion({
      label: 'Region B',
      level: 'region',
      mapboxId: 'rd.regionB',
      parent: countryA,
    })
    cityA = await createRegion({
      label: 'City A',
      level: 'city',
      mapboxId: 'rd.cityA',
      parent: regionA,
    })
    cityB = await createRegion({
      label: 'City B',
      level: 'city',
      mapboxId: 'rd.cityB',
      parent: regionB,
    })
    venueA = await createRegion({
      label: 'Venue A',
      level: 'venue',
      mapboxId: 'rd.venueA',
      parent: cityA,
    })
  })

  afterAll(async () => {
    await cleanup?.()
  })

  describe('from a Country (the tree root)', () => {
    it('lists regions, then cities at any depth — not just direct children', async () => {
      // cityA/cityB sit under regions, never directly under the country.
      // Matching `parent` would miss them entirely.
      expect(await areaIds(countryA)).toEqual([regionA, regionB, cityA, cityB])
    })

    it('names each one’s direct parent, which the tree nests by', async () => {
      const areas = await readAreas(countryA)
      expect(areas.map(({ parent }) => parent)).toEqual([countryA, countryA, regionA, regionB])
    })

    it('lists venues at any depth (3 hops down)', async () => {
      const country = await readRegion(countryA)
      expect(venueIds(country)).toEqual([venueA])
    })
  })

  describe('from a Region (scoping to its own subtree)', () => {
    it('lists the cities beneath it — not a sibling region’s, nor itself', async () => {
      expect(await areaIds(regionA)).toEqual([cityA])
    })

    it('lists venues beneath its cities (2 hops down)', async () => {
      const region = await readRegion(regionA)
      expect(venueIds(region)).toEqual([venueA])
    })

    it('shows an empty venues tab when the subtree has none', async () => {
      const region = await readRegion(regionB)
      expect(venueIds(region)).toEqual([])
    })
  })

  describe('from a City', () => {
    it('lists its direct venues', async () => {
      const city = await readRegion(cityA)
      expect(venueIds(city)).toEqual([venueA])
    })
  })

  describe('locale independence', () => {
    it('returns the same descendant set in a non-default locale (cs)', async () => {
      // The tree is created in the default locale (en). Breadcrumbs are
      // non-localized (see Regions.ts), so the reverse-lookup on `breadcrumbs.doc`
      // is locale-stable — the descendant set a manager sees must not depend on
      // the admin UI locale.
      const en = await readRegion(countryA, 'en')
      const cs = await readRegion(countryA, 'cs')

      expect(venueIds(cs)).toEqual(venueIds(en))
      expect(await areaIds(countryA, 'cs')).toEqual(await areaIds(countryA, 'en'))
      // And the sets are genuinely non-empty (guards against "both empty" passing).
      expect(venueIds(cs)).toEqual([venueA])
      expect(await areaIds(countryA, 'cs')).toEqual([regionA, regionB, cityA, cityB])
    })
  })

  // Canonical Atlas web path/URL — the ordered ancestor slug chain (incl. self),
  // built read-time from the breadcrumbs + current slugs.
  describe('canonical webPath / webUrl', () => {
    // A separate country → city pair (no region level) for the region-optional
    // shape and the slug-rename recompute check, kept off the shared tree so it
    // cannot disturb the child-tab assertions above.
    let countryZ: number
    let cityZ: number

    beforeAll(async () => {
      countryZ = await createRegion({
        label: 'Country Z',
        level: 'country',
        mapboxId: 'wp.countryZ',
      })
      cityZ = await createRegion({
        label: 'City Z',
        level: 'city',
        mapboxId: 'wp.cityZ',
        parent: countryZ,
      })
    })

    it('builds the full ancestor slug chain including the node itself', async () => {
      const [country, region, city, venue] = await Promise.all([
        readRegion(countryA),
        readRegion(regionA),
        readRegion(cityA),
        readRegion(venueA),
      ])
      const c = String(country.slug)
      const r = String(region.slug)
      const ci = String(city.slug)
      expect(country.webPath).toBe(`/${c}`)
      expect(region.webPath).toBe(`/${c}/${r}`)
      expect(city.webPath).toBe(`/${c}/${r}/${ci}`)
      expect(venue.webPath).toBe(`/${c}/${r}/${ci}/${String(venue.slug)}`)
    })

    it('collapses the region-optional shape (a city directly under a country)', async () => {
      const [country, city] = await Promise.all([readRegion(countryZ), readRegion(cityZ)])
      expect(city.webPath).toBe(`/${String(country.slug)}/${String(city.slug)}`)
    })

    it('exposes webUrl as webPath joined to the canonical base for the region', async () => {
      const country = await readRegion(countryA)
      // No client owns this region, so the base is the We Meditate surface
      // (#634). It is deliberately *not* the Atlas host any more — that host is
      // noindex on three layers, so a canonical URL there named a page we had
      // told search engines to ignore.
      const expectedBase = `${serverEnv.WEMEDITATE_WEB_URL}${serverEnv.WEMEDITATE_ATLAS_BASE_PATH}`
      expect(country.webUrl).toBe(`${expectedBase}${String(country.webPath)}`)
      expect(country.webUrl).not.toContain(serverEnv.SAHAJATLAS_URL)
      // appUrl is always emitted but null — there's no Atlas app deep-link base.
      expect(country.appUrl).toBeNull()
    })

    it('reflects an ancestor slug rename on the next read (no stored path)', async () => {
      const before = await readRegion(cityZ)
      await payload.update({
        collection: 'regions',
        id: countryZ,
        overrideAccess: true,
        data: createData<'regions'>({ slug: 'country-z-renamed' }),
      })
      const after = await readRegion(cityZ)
      expect(after.webPath).not.toBe(before.webPath)
      expect(after.webPath).toBe(`/country-z-renamed/${String(after.slug)}`)
    })

    // Most country slugs are their ISO alpha-2 code (#556, and the picker still
    // fills a new one with it), so this holds that the two-letter segment routes
    // through every descendant's webPath — not that a country's slug must be one.
    it('routes an ISO-slugged country through the whole descendant chain', async () => {
      const countryIso = await createRegion({
        label: 'Belgium',
        level: 'country',
        mapboxId: 'wp.countryIso',
        slug: 'be',
      })
      const cityIso = await createRegion({
        label: 'Antwerp',
        level: 'city',
        mapboxId: 'wp.cityIso',
        parent: countryIso,
      })

      const [country, city] = await Promise.all([readRegion(countryIso), readRegion(cityIso)])
      expect(country.slug).toBe('be')
      expect(country.webPath).toBe('/be')
      expect(city.webPath).toBe(`/be/${String(city.slug)}`)
    })

    // The atlas reads a country's code from `isoCode` (#1360), so a slug need not be it.
    it('keeps a geocoded country slugged from its name', async () => {
      const mapboxId = Buffer.from('urn:mbxplc:isoFree').toString('base64url')
      const country = await createRegion({
        label: 'Tuvalu',
        level: 'country',
        mapboxId,
        isoCode: 'TV',
      })

      expect((await readRegion(country)).slug).toBe('tuvalu')
    })

    // A region named for a route word would shadow that route. The generator writes its slug
    // beside the field's validator, so the refusal is a hook after both.
    it('refuses a route word as a slug, generated or typed', async () => {
      const refused = {
        data: { errors: [{ path: 'slug', message: expect.stringContaining('is reserved') }] },
      }
      await expect(
        createRegion({
          label: 'Search',
          level: 'city',
          mapboxId: 'wp.routeWord',
          parent: countryZ,
        }),
      ).rejects.toMatchObject(refused)
      await expect(
        createRegion({
          label: 'Calendar Town',
          level: 'city',
          mapboxId: 'wp.routeWordTyped',
          parent: countryZ,
          slug: 'calendar',
        }),
      ).rejects.toMatchObject(refused)
    })
  })

  describe('a country or state ISO code', () => {
    // The field is shown only at `level: 'region'`, and Payload skips a validator under a false
    // `admin.condition` — so the refusal is a field hook, which runs whatever the level. A level
    // the field is hidden on is the only thing that tells the two apart (#1329).
    it('is refused its shape at a level the field is hidden on', async () => {
      await expect(
        createRegion({
          label: 'Hidden Code City',
          level: 'city',
          mapboxId: 'wp.isoHiddenCity',
          parent: countryA,
          isoCode: 'not a code',
        }),
      ).rejects.toMatchObject({
        data: { errors: [{ path: 'isoCode', message: expect.stringContaining('ISO code') }] },
      })
    })

    it('is stored upper-case on the state it belongs to', async () => {
      const state = await createRegion({
        label: 'Coded State',
        level: 'region',
        mapboxId: 'wp.isoCodedState',
        parent: countryA,
        isoCode: ' in-mh ',
      })
      expect((await readRegion(state)).isoCode).toBe('IN-MH')
    })

    it("is a country's two letters on a country", async () => {
      const country = await createRegion({
        label: 'Coded Country',
        level: 'country',
        mapboxId: 'wp.isoCodedCountry',
        isoCode: ' fr ',
      })
      expect((await readRegion(country)).isoCode).toBe('FR')
    })

    // The atlas finds a country's classes by its code (sydevs/SahajAtlasWeb#644). Here the Mapbox
    // lookup fills nothing, as it does while Mapbox is down.
    it('is required on a geocoded country', async () => {
      const mapboxId = Buffer.from('urn:mbxplc:codeless').toString('base64url')
      await expect(
        createRegion({ label: 'Codeless Country', level: 'country', mapboxId }),
      ).rejects.toMatchObject({
        data: { errors: [{ path: 'isoCode', message: expect.stringContaining('ISO code') }] },
      })
    })
  })
})
