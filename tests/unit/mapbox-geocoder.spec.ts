import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { localeLanguages } from '@/lib/locales'
import {
  geocodeLocation,
  lookupAddressNames,
  lookupMapboxPlace,
  type GeocodeLocationArgs,
} from '@/lib/mapbox/geocoder'
import { capture } from '@/plugins/sentry/capture'

// Hoisted above every import by vitest, so the geocoder binds the mock.
vi.mock('@/plugins/sentry/capture', () => ({ capture: vi.fn() }))

/** Stub global fetch with a per-URL handler returning a Geocoding v6-shaped body. */
function stubFetch(handler: (url: string) => { status?: number; body: unknown }) {
  const fetchSpy = vi.fn(async (input: unknown) => {
    const { status = 200, body } = handler(String(input))
    return { ok: status < 300, status, json: async () => body } as Response
  })
  vi.stubGlobal('fetch', fetchSpy)
  return fetchSpy
}

/** Answer each call with the next status in turn, then a hit for every call after. */
function stubStatuses(...statuses: number[]) {
  let call = 0
  const hit = {
    features: [
      {
        properties: { mapbox_id: 'mbx-late', name: 'Berlin' },
        geometry: { coordinates: [13.4, 52.5] },
      },
    ],
  }
  return stubFetch(() => {
    const status = statuses[call++]
    return status === undefined ? { body: hit } : { status, body: {} }
  })
}

/** Run a lookup to its end with the retry backoff skipped. */
async function settled<T>(promise: Promise<T>): Promise<T> {
  await vi.runAllTimersAsync()
  return promise
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN', 'test-token')
  vi.useFakeTimers()
})

afterEach(() => {
  vi.mocked(capture).mockClear()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('geocodeLocation', () => {
  /** A Geocoding v6 body with the context layers the import reads. */
  const placed = (context: Record<string, unknown>, properties: Record<string, unknown> = {}) => ({
    features: [
      {
        properties: { mapbox_id: 'mbx-address', feature_type: 'address', context, ...properties },
        geometry: { coordinates: [13.4186, 52.5026] },
      },
    ],
  })

  const berlinContext = {
    country: { mapbox_id: 'mbx-de', name: 'Germany', country_code: 'DE' },
    region: { mapbox_id: 'mbx-be', name: 'Berlin', region_code: 'BE', region_code_full: 'DE-BE' },
    postcode: { mapbox_id: 'mbx-10999', name: '10999' },
    place: { mapbox_id: 'mbx-berlin', name: 'Berlin' },
  }

  /** The found location, or a thrown assertion naming the status instead. */
  async function located(args: GeocodeLocationArgs) {
    const outcome = await geocodeLocation(args)
    if (outcome.status !== 'found') throw new Error(`expected a location, got ${outcome.status}`)
    return outcome.location
  }

  it('returns the point, the matched feature, its grade and the places around it', async () => {
    const graded = { place: 'matched', postcode: 'matched', confidence: 'exact' }
    stubFetch(() => ({ body: placed(berlinContext, { match_code: graded }) }))
    expect(
      await located({
        kind: 'address',
        address: 'Oranienstraße 25, Berlin',
        city: 'Berlin',
        countryCode: 'DE',
      }),
    ).toEqual({
      mapboxId: 'mbx-address',
      featureType: 'address',
      latitude: 52.5026,
      longitude: 13.4186,
      placeName: 'Berlin',
      placeId: 'mbx-berlin',
      postcode: '10999',
      stateId: 'mbx-be',
      countryId: 'mbx-de',
      matchCode: graded,
      fullAddress: null,
      names: {},
    })
  })

  /**
   * ⚠ **Field by field, and permanent.** One line — street, town, state and
   * postcode joined — let Mapbox put Köln's Hansaring in Kiel; the import also
   * stores what comes back, which Mapbox's terms allow only for a permanent
   * geocode.
   */
  it('sends the address as structured fields, to Geocoding v6, as permanent', async () => {
    let seenUrl = ''
    stubFetch((url) => {
      seenUrl = url
      return { body: placed(berlinContext) }
    })
    await geocodeLocation({
      kind: 'address',
      address: 'Hansaring 22',
      postcode: '50670',
      city: 'Köln',
      region: 'NRW',
      countryCode: 'DE',
    })
    const url = new URL(seenUrl)
    expect(url.pathname).toBe('/search/geocode/v6/forward')
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      address_line1: 'Hansaring 22',
      postcode: '50670',
      place: 'Köln',
      region: 'NRW',
      country: 'de',
      permanent: 'true',
    })
    expect(url.searchParams.has('q')).toBe(false)
  })

  it('asks a town lookup for a town, and sends no address', async () => {
    let seenUrl = ''
    stubFetch((url) => {
      seenUrl = url
      return { body: placed(berlinContext) }
    })
    await geocodeLocation({ kind: 'place', city: 'Leipzig', countryCode: 'DE' })
    const url = new URL(seenUrl)
    expect(url.searchParams.get('types')).toBe('place,locality')
    expect(url.searchParams.has('address_line1')).toBe(false)
  })

  it('asks a point lookup for the town at the point, from the reverse endpoint', async () => {
    let seenUrl = ''
    stubFetch((url) => {
      seenUrl = url
      return { body: placed(berlinContext) }
    })
    await geocodeLocation({ kind: 'point', latitude: 52.5, longitude: 13.4, countryCode: 'DE' })
    const url = new URL(seenUrl)
    expect(url.pathname).toBe('/search/geocode/v6/reverse')
    expect(url.searchParams.get('latitude')).toBe('52.5')
    expect(url.searchParams.get('longitude')).toBe('13.4')
    expect(url.searchParams.get('types')).toBe('place,locality')
    expect(url.searchParams.get('permanent')).toBe('true')
  })

  it('asks a postcode lookup for the postcode alone, wherever it lies', async () => {
    let seenUrl = ''
    stubFetch((url) => {
      seenUrl = url
      return {
        body: placed(berlinContext, {
          mapbox_id: 'mbx-10999',
          feature_type: 'postcode',
          name: '10999',
        }),
      }
    })
    const location = await located({
      kind: 'postcode',
      postcode: '10999',
      countryCode: 'DE',
    })
    const url = new URL(seenUrl)
    expect(url.searchParams.get('types')).toBe('postcode')
    expect(url.searchParams.get('postcode')).toBe('10999')
    expect(url.searchParams.has('place')).toBe(false)
    expect(url.searchParams.has('address_line1')).toBe(false)
    expect(location).toMatchObject({ featureType: 'postcode', postcode: '10999', matchCode: null })
  })

  it('reports a match coarser than an address by its own feature type', async () => {
    stubFetch(() => ({
      body: placed(berlinContext, { mapbox_id: 'mbx-street', feature_type: 'street' }),
    }))
    expect(
      await located({
        kind: 'address',
        address: 'Oranienstraße 999, Berlin',
        city: 'Berlin',
        countryCode: 'DE',
      }),
    ).toMatchObject({
      mapboxId: 'mbx-street',
      featureType: 'street',
      placeId: 'mbx-berlin',
    })
  })

  it('takes a town that is itself the match as its own place', async () => {
    // A `place` feature has no `place` layer above it, so a city lookup used to
    // come back with no place id at all, and phase 5 had nothing to match on.
    stubFetch(() => ({
      body: placed(
        { country: berlinContext.country, region: berlinContext.region },
        { mapbox_id: 'mbx-berlin', name: 'Berlin', feature_type: 'place' },
      ),
    }))
    expect(await located({ kind: 'place', city: 'Berlin', countryCode: 'DE' })).toMatchObject({
      placeName: 'Berlin',
      placeId: 'mbx-berlin',
    })
  })

  it('prefers the place above a locality to the locality itself', async () => {
    stubFetch(() => ({
      body: placed(berlinContext, {
        mapbox_id: 'mbx-kreuzberg',
        name: 'Kreuzberg',
        feature_type: 'locality',
      }),
    }))
    expect((await located({ kind: 'place', city: 'Kreuzberg', countryCode: 'DE' })).placeId).toBe(
      'mbx-berlin',
    )
  })

  it("restricts the search to the caller's country and asks for its own types", async () => {
    let seenUrl = ''
    stubFetch((url) => {
      seenUrl = url
      return { body: placed(berlinContext) }
    })
    await geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })
    expect(seenUrl).toContain('country=de')
    expect(seenUrl).toContain('types=place%2Clocality')
  })

  it("reads a context layer's id under either key Mapbox spells it with", async () => {
    // `@mapbox/search-js-core` types it as `id`; the API reference calls it
    // `mapbox_id`. Both have to resolve, or phase 5 matches no existing region.
    stubFetch(() => ({
      body: placed({ ...berlinContext, place: { id: 'mbx-berlin', name: 'Berlin' } }),
    }))
    expect((await located({ kind: 'place', city: 'Berlin', countryCode: 'DE' })).placeId).toBe(
      'mbx-berlin',
    )
  })

  it('reads the city off `locality` where a country files one below `place`', async () => {
    stubFetch(() => ({
      body: placed({
        country: berlinContext.country,
        locality: { mapbox_id: 'mbx-loc', name: 'Harlem' },
      }),
    }))
    expect(await located({ kind: 'place', city: 'Harlem', countryCode: 'DE' })).toMatchObject({
      placeName: 'Harlem',
      placeId: 'mbx-loc',
    })
  })

  describe('a town lookup keeps only the town asked for', () => {
    // v6's structured `place` answers a town it has no match for with another:
    // `place=Vikaspuri&region=Delhi` answered Indore, 800 km off.
    const town = (
      name: string,
      featureType: string,
      context: Record<string, unknown>,
      [longitude, latitude]: number[] = [77.07, 28.64],
    ) => ({
      features: [
        {
          properties: {
            mapbox_id: `mbx-${name.toLowerCase()}`,
            name,
            feature_type: featureType,
            context,
          },
          geometry: { coordinates: [longitude, latitude] },
        },
      ],
    })
    const state = (name: string, code: string) => ({
      mapbox_id: `mbx-${code}`,
      name,
      region_code: code,
      region_code_full: `XX-${code}`,
    })
    /** Mapbox's own state of the name the row wrote, by its extent. */
    const extent = (bbox: number[]) => ({
      features: [
        { properties: { feature_type: 'region', bbox }, geometry: { coordinates: [0, 0] } },
      ],
    })
    const indore = town('Indore', 'place', { region: state('Madhya Pradesh', 'MP') })
    // `Taguatinga, Distrito Federal` answered the Taguatinga in Tocantins, 700 km off.
    const tocantins = town(
      'Taguatinga',
      'place',
      { region: state('Tocantins', 'TO') },
      [-46.43, -12.4],
    )
    const taguatinga: GeocodeLocationArgs = {
      kind: 'place',
      city: 'Taguatinga',
      region: 'Distrito Federal',
      countryCode: 'BR',
    }

    type Ask = 'structured' | 'freeText' | 'state' | 'stateless' | 'statelessFreeText'

    /** The state's extent, or the town asked structured or as free text, with the state or without. */
    function askOf(url: URL): Ask {
      if (url.searchParams.get('types') === 'region') return 'state'
      const q = url.searchParams.get('q')
      if (q === null) return url.searchParams.has('region') ? 'structured' : 'stateless'
      return q.includes(',') ? 'freeText' : 'statelessFreeText'
    }

    /** Answer each ask with its own body, or a bare status; an unlisted ask finds nothing. */
    function stubAsks(answers: Partial<Record<Ask, unknown>>) {
      const asked: { ask: Ask; url: URL }[] = []
      stubFetch((raw) => {
        const url = new URL(raw)
        asked.push({ ask: askOf(url), url })
        const answer = answers[askOf(url)] ?? { features: [] }
        return typeof answer === 'number' ? { status: answer, body: {} } : { body: answer }
      })
      return asked
    }

    it('finds a suburb by free text when the structured answer is another town', async () => {
      const vikaspuri = town('Vikaspuri', 'locality', {
        region: state('Delhi', 'DL'),
        place: { mapbox_id: 'mbx-new-delhi', name: 'New Delhi' },
      })
      const asked = stubAsks({ structured: indore, freeText: vikaspuri })
      expect(
        await located({ kind: 'place', city: 'Vikaspuri', region: 'Delhi', countryCode: 'IN' }),
      ).toMatchObject({ placeName: 'New Delhi', placeId: 'mbx-new-delhi' })
      expect(asked.map(({ ask }) => ask)).toEqual(['structured', 'freeText'])
      expect(Object.fromEntries(asked[1].url.searchParams)).toMatchObject({
        q: 'Vikaspuri, Delhi',
        types: 'place,locality',
        country: 'in',
        permanent: 'true',
      })
    })

    it('reports a town no answer names as a miss, though every ask agrees on one', async () => {
      // `Halton Region, Ontario` was answered Alton by every ask.
      const asked = stubAsks({
        structured: indore,
        freeText: indore,
        stateless: indore,
        statelessFreeText: indore,
      })
      expect(
        await geocodeLocation({
          kind: 'place',
          city: 'Xyzzyville',
          region: 'Karnataka',
          countryCode: 'IN',
        }),
      ).toEqual({ status: 'missed' })
      expect(asked.map(({ ask }) => ask)).toEqual([
        'structured',
        'freeText',
        'stateless',
        'statelessFreeText',
      ])
    })

    it.each([
      ['New York', 'New York City', 'found'],
      ['Wentworth Falls', 'Wentworth', 'missed'],
    ])('takes %s answered %s only when the answer adds words', async (city, name, status) => {
      stubFetch(() => ({ body: town(name, 'place', {}) }))
      expect((await geocodeLocation({ kind: 'place', city, countryCode: 'US' })).status).toBe(
        status,
      )
    })

    it.each(['Maharashtra', 'MH', 'XX-MH', 'महाराष्ट्र'])(
      'takes a town in the state the row wrote, by name, code or translation (%s)',
      async (region) => {
        const inMaharashtra = town('Andheri', 'locality', {
          region: { ...state('Maharashtra', 'MH'), translations: { hi: { name: 'महाराष्ट्र' } } },
          place: { mapbox_id: 'mbx-mumbai', name: 'Mumbai' },
        })
        const asked = stubAsks({ structured: indore, freeText: inMaharashtra })
        expect(
          (await located({ kind: 'place', city: 'Andheri', region, countryCode: 'IN' })).placeName,
        ).toBe('Mumbai')
        expect(asked.map(({ ask }) => ask)).not.toContain('state')
      },
    )

    it('refuses a namesake outside the state the row wrote, asking its extent once', async () => {
      const brasilia = town('Brasília', 'place', { region: state('Federal District', 'DF') })
      const asked = stubAsks({
        structured: brasilia,
        freeText: tocantins,
        state: extent([-48.29, -16.05, -47.31, -15.5]),
        stateless: tocantins,
        statelessFreeText: tocantins,
      })
      expect(await geocodeLocation(taguatinga)).toEqual({ status: 'missed' })
      expect(asked.filter(({ ask }) => ask === 'state')).toHaveLength(1)
    })

    const lazio = [11.45, 40.78, 14.03, 42.84]
    // Fiji's box crosses the antimeridian, so its west exceeds its east.
    const fiji = [177, -21, -178, -12]

    it.each([
      ['inside its box', lazio, [12.48, 41.89], 'found'],
      ['north of its box', lazio, [12.48, 43.5], 'missed'],
      ['inside a box across the antimeridian', fiji, [-179.5, -16.5], 'found'],
      ['west of a box across the antimeridian', fiji, [170, -16.5], 'missed'],
    ])(
      'places a town filed under another state by the row’s state, %s',
      async (_, bbox, point, status) => {
        // Italy files a town under its province: Rome's state is `Rome`, not `Lazio`.
        const rome = town('Rome', 'place', { region: state('Rome', 'RM') }, point)
        const asked = stubAsks({ structured: rome, state: extent(bbox) })
        expect(
          (
            await geocodeLocation({
              kind: 'place',
              city: 'Rome',
              region: 'Lazio',
              countryCode: 'IT',
            })
          ).status,
        ).toBe(status)
        const states = asked.filter(({ ask }) => ask === 'state')
        expect(states.map(({ url }) => url.searchParams.get('q'))).toEqual(['Lazio'])
      },
    )

    it('takes the town by name alone where Mapbox knows no state of that name', async () => {
      const street = town('Street', 'place', { region: state('England', 'ENG') })
      const hailsham = town('Hailsham', 'place', { region: state('England', 'ENG') }, [0.26, 50.86])
      stubAsks({ structured: street, freeText: hailsham })
      expect(
        (
          await located({
            kind: 'place',
            city: 'Hailsham',
            region: 'South East',
            countryCode: 'GB',
          })
        ).placeName,
      ).toBe('Hailsham')
    })

    it('takes an exonym by the name Mapbox gives the town in a locale’s language', async () => {
      // Asked in Italian, named in English: `Padova` is Padua's `it` name.
      const padua = town('Padua', 'place', {
        place: { mapbox_id: 'mbx-padua', name: 'Padua', translations: { it: { name: 'Padova' } } },
      })
      const asked = stubAsks({ stateless: padua })
      expect(await located({ kind: 'place', city: 'Padova', countryCode: 'IT' })).toMatchObject({
        placeName: 'Padua',
        placeId: 'mbx-padua',
        names: { en: 'Padua', it: 'Padova' },
      })
      expect(asked).toHaveLength(1)
      expect(asked[0].url.searchParams.get('language')?.split(',')).toEqual(
        expect.arrayContaining(['en', 'it']),
      )
    })

    it('asks again in English when Mapbox refuses the list of languages', async () => {
      const asked: URL[] = []
      stubFetch((raw) => {
        const url = new URL(raw)
        asked.push(url)
        return url.searchParams.get('language') === 'en'
          ? { body: town('Berlin', 'place', {}) }
          : { status: 422, body: { message: 'language is not supported' } }
      })
      expect((await located({ kind: 'place', city: 'Berlin', countryCode: 'DE' })).placeName).toBe(
        'Berlin',
      )
      expect(asked.map((url) => url.searchParams.get('language'))).toEqual([
        expect.stringContaining(','),
        'en',
      ])
    })

    it('pays that refusal once, not on each of a lookup’s asks', async () => {
      const asked: (null | string)[] = []
      stubFetch((raw) => {
        const language = new URL(raw).searchParams.get('language')
        asked.push(language)
        return language === 'en'
          ? { body: { features: [] } }
          : { status: 422, body: { message: 'language is not supported' } }
      })
      expect(await geocodeLocation(taguatinga)).toEqual({ status: 'missed' })
      expect(asked).toEqual([expect.stringContaining(','), 'en', 'en', 'en', 'en'])
    })

    it('matches a town by its name without accents, case or punctuation', async () => {
      const fetchSpy = stubFetch(() => ({ body: town('Saint-Étienne', 'place', {}) }))
      expect(
        (await located({ kind: 'place', city: 'saint etienne', countryCode: 'FR' })).placeName,
      ).toBe('Saint-Étienne')
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    })

    it.each<Ask>(['freeText', 'state'])(
      'passes an outage on the %s ask straight on',
      async (ask) => {
        stubAsks({ structured: indore, freeText: tocantins, [ask]: 503 })
        expect(await settled(geocodeLocation(taguatinga))).toEqual({ status: 'unavailable' })
      },
    )

    it('leaves an address lookup to its caller, which compares towns itself', async () => {
      const asked = stubAsks({ stateless: indore })
      expect(
        (await located({ kind: 'address', address: 'C-1', city: 'Vikaspuri', countryCode: 'IN' }))
          .placeName,
      ).toBe('Indore')
      expect(asked.map(({ url }) => url.searchParams.get('language'))).toEqual(['en'])
    })
  })

  it('leaves the town null when Mapbox sent no context', async () => {
    stubFetch(() => ({ body: placed({}) }))
    expect(
      await located({ kind: 'address', address: 'Somewhere', city: 'Berlin', countryCode: 'DE' }),
    ).toMatchObject({ placeName: null, placeId: null })
  })

  describe('a miss and an outage are different answers', () => {
    // ⚠ The whole point of the three-way outcome: a caller writing a permanent
    // row error on an outage turns minutes of Mapbox trouble into addresses a
    // volunteer can only fix by re-uploading the file.

    it('reports an empty result set as a miss', async () => {
      stubFetch(() => ({ body: { features: [] } }))
      expect(await geocodeLocation({ kind: 'place', city: 'Nowhere', countryCode: 'DE' })).toEqual({
        status: 'missed',
      })
    })

    it('reports a feature with no coordinates as a miss', async () => {
      stubFetch(() => ({ body: { features: [{ properties: { context: berlinContext } }] } }))
      expect(await geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })).toEqual({
        status: 'missed',
      })
    })

    it('reports a server error that outlasts the retries as unavailable', async () => {
      const fetchSpy = stubFetch(() => ({ status: 503, body: {} }))
      expect(
        await settled(geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })),
      ).toEqual({
        status: 'unavailable',
      })
      expect(fetchSpy).toHaveBeenCalledTimes(3)
    })

    it('reports a network failure that outlasts the retries as unavailable', async () => {
      const fetchSpy = vi.fn(async () => {
        throw new Error('ECONNRESET')
      })
      vi.stubGlobal('fetch', fetchSpy)
      expect(
        await settled(geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })),
      ).toEqual({
        status: 'unavailable',
      })
      expect(fetchSpy).toHaveBeenCalledTimes(3)
    })

    it.each([500, 502, 503, 504, 429, 408])(
      'retries a %i and takes the answer after it',
      async (status) => {
        const fetchSpy = stubStatuses(status)
        const outcome = await settled(
          geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' }),
        )
        expect(outcome.status).toBe('found')
        expect(fetchSpy).toHaveBeenCalledTimes(2)
      },
    )

    it('gives each attempt its own bounded timeout', async () => {
      const timeout = vi.spyOn(AbortSignal, 'timeout')
      stubFetch(() => ({ status: 503, body: {} }))
      await settled(geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' }))
      expect(timeout).toHaveBeenCalledTimes(3)
      for (const [ms] of timeout.mock.calls) expect(ms).toBeLessThanOrEqual(8_000)
      timeout.mockRestore()
    })

    it('reports a feature v6 answered in an unknown shape as unavailable, and names it', async () => {
      // A drifted shape read as a feature stores an empty town and an empty point
      // for a row Mapbox answered perfectly well, and nothing says so afterwards.
      const fetchSpy = stubFetch(() => ({ body: { features: [{ id: 'mbx-1' }] } }))
      expect(
        await settled(geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })),
      ).toEqual({ status: 'unavailable' })
      // Asking again cannot change a contract, so the retries are not spent on it.
      expect(fetchSpy).toHaveBeenCalledTimes(1)
      // `unavailable` alone reads as an outage, so the report is what names the drift.
      expect(capture).toHaveBeenCalledWith(expect.objectContaining({ level: 'warning' }))
    })

    it('takes a coordinate pair shorter than two as unavailable, not as a point', async () => {
      // `locationOf` writes the second element into a latitude column, so a one-item
      // pair read as a feature is the stored `undefined` this schema exists to refuse.
      stubFetch(() => ({
        body: { features: [{ properties: { name: 'Berlin' }, geometry: { coordinates: [13.4] } }] },
      }))
      expect(
        await settled(geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })),
      ).toEqual({ status: 'unavailable' })
    })

    it('reads a key v6 spelled null as an absent one, not as a broken answer', async () => {
      // GeoJSON spells an unlocated feature `"geometry": null`, and v6 nulls a layer's
      // name rather than leaving the key out. Refusing those would turn every such
      // answer into an outage a volunteer's whole upload fails on.
      stubFetch(() => ({
        body: {
          features: [
            { geometry: null, properties: { name: 'Berlin', full_address: null, context: null } },
          ],
        },
      }))
      expect(
        await settled(geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })),
      ).toEqual({ status: 'missed' })
    })

    it('reports a 200 whose body is not a result as unavailable, not as a miss', async () => {
      // Read as "no features", an aborted or truncated body would become a
      // permanent "could not find this location" for a row Mapbox never
      // answered.
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            ({
              ok: true,
              status: 200,
              json: async () => {
                throw new DOMException('The operation was aborted.', 'AbortError')
              },
            }) as unknown as Response,
        ),
      )
      expect(
        await settled(geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })),
      ).toEqual({
        status: 'unavailable',
      })

      stubFetch(() => ({ body: '<html>gateway</html>' }))
      expect(
        await settled(geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })),
      ).toEqual({
        status: 'unavailable',
      })
    })

    it('reports a missing token as unconfigured, without calling fetch', async () => {
      vi.stubEnv('NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN', '')
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      expect(await geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })).toEqual({
        status: 'unconfigured',
        httpStatus: null,
      })
      expect(fetchSpy).not.toHaveBeenCalled()
    })

    it.each([401, 403])('reports a %i as unconfigured, without retrying', async (status) => {
      // The token is wrong for every row alike, so no row may carry it as an error.
      const fetchSpy = stubFetch(() => ({ status, body: {} }))
      expect(
        await settled(geocodeLocation({ kind: 'place', city: 'Berlin', countryCode: 'DE' })),
      ).toEqual({
        status: 'unconfigured',
        httpStatus: status,
      })
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    })
  })

  describe('a refusal is an answer about the query', () => {
    it.each([400, 404, 422])('reports a %i as refused, once, with its status', async (status) => {
      // ⚠ Retrying it, or reporting it as an outage, stalls the batch on this
      // row for good: every resume asks the same query and gets the same 4xx.
      const fetchSpy = stubFetch(() => ({
        status,
        body: { message: 'Query too long - 21/20 tokens' },
      }))
      expect(
        await settled(
          geocodeLocation({
            kind: 'address',
            address: 'x'.repeat(300),
            city: 'Berlin',
            countryCode: 'DE',
          }),
        ),
      ).toEqual({
        status: 'refused',
        httpStatus: status,
        message: 'Query too long - 21/20 tokens',
      })
      expect(fetchSpy).toHaveBeenCalledTimes(1)
    })

    it('reports a blank query as a miss, without calling fetch', async () => {
      const fetchSpy = vi.fn()
      vi.stubGlobal('fetch', fetchSpy)
      expect(await geocodeLocation({ kind: 'place', city: '  ', countryCode: 'DE' })).toEqual({
        status: 'missed',
      })
      expect(fetchSpy).not.toHaveBeenCalled()
    })
  })
})

describe('lookupMapboxPlace', () => {
  const QUEBEC = 'dXJuOm1ieHBsYzpBNnBJSnc'
  const answer = (mapboxId: string, extra: Record<string, unknown> = {}) => ({
    features: [
      {
        properties: { mapbox_id: mapboxId, ...extra },
        geometry: { coordinates: [-71.20278, 46.812187] },
      },
    ],
  })

  it('asks for the id permanently, with no type or country narrowing', async () => {
    const fetchSpy = stubFetch(() => ({ body: answer(QUEBEC) }))
    await lookupMapboxPlace(QUEBEC)
    const url = new URL(String(fetchSpy.mock.calls[0]?.[0]))
    expect(url.searchParams.get('q')).toBe(QUEBEC)
    expect(url.searchParams.get('permanent')).toBe('true')
    expect(url.searchParams.has('types')).toBe(false)
    expect(url.searchParams.has('country')).toBe(false)
  })

  it('returns the feature point as latitude and longitude', async () => {
    stubFetch(() => ({ body: answer(QUEBEC) }))
    expect(await lookupMapboxPlace(QUEBEC)).toEqual({
      status: 'found',
      latitude: 46.812187,
      longitude: -71.20278,
      isoCode: null,
      bbox: null,
      names: {},
    })
  })

  it('returns the place’s own box, and none for a malformed one', async () => {
    const boxed = (bbox: unknown) => answer(QUEBEC, { bbox })
    stubFetch(() => ({ body: boxed([-71.55, 46.73, -71.13, 46.98]) }))
    expect(await lookupMapboxPlace(QUEBEC)).toMatchObject({ bbox: [-71.55, 46.73, -71.13, 46.98] })
    stubFetch(() => ({ body: boxed([-71.55, 46.73]) }))
    expect(await lookupMapboxPlace(QUEBEC)).toMatchObject({ bbox: null })
    stubFetch(() => ({ body: boxed([-71.55, 46.98, -71.13, 46.73]) }))
    expect(await lookupMapboxPlace(QUEBEC)).toMatchObject({ bbox: null })
  })

  it('reads a country’s or state’s ISO code off its own layer', async () => {
    const region = (featureType: string) => ({
      features: [
        {
          properties: {
            mapbox_id: QUEBEC,
            feature_type: featureType,
            context: {
              country: { mapbox_id: QUEBEC, country_code: 'CA' },
              region: { mapbox_id: QUEBEC, region_code: 'QC', region_code_full: 'CA-QC' },
            },
          },
          geometry: { coordinates: [-71.20278, 46.812187] },
        },
      ],
    })
    stubFetch(() => ({ body: region('region') }))
    expect(await lookupMapboxPlace(QUEBEC)).toMatchObject({ isoCode: 'CA-QC' })
    stubFetch(() => ({ body: region('country') }))
    expect(await lookupMapboxPlace(QUEBEC)).toMatchObject({ isoCode: 'CA' })
    // A city carries both layers, which are its state's and country's codes, not its own.
    stubFetch(() => ({ body: region('place') }))
    expect(await lookupMapboxPlace(QUEBEC)).toMatchObject({ isoCode: null })
  })

  it('refuses a feature whose id is not the one asked for', async () => {
    stubFetch(() => ({ body: answer('some-other-place') }))
    expect(await lookupMapboxPlace(QUEBEC)).toEqual({ status: 'missed' })
  })

  it('misses on no features and asks nothing without a token', async () => {
    stubFetch(() => ({ body: { features: [] } }))
    expect(await lookupMapboxPlace(QUEBEC)).toEqual({ status: 'missed' })
    vi.stubEnv('NEXT_PUBLIC_MAPBOX_ACCESS_TOKEN', '')
    const fetchSpy = stubFetch(() => ({ body: answer(QUEBEC) }))
    expect(await lookupMapboxPlace(QUEBEC)).toEqual({ status: 'unconfigured', httpStatus: null })
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('reports a rejected token as unconfigured and a Mapbox refusal as refused', async () => {
    stubFetch(() => ({ status: 401, body: {} }))
    expect(await lookupMapboxPlace(QUEBEC)).toEqual({ status: 'unconfigured', httpStatus: 401 })
    stubFetch(() => ({ status: 422, body: { message: 'bad' } }))
    expect(await lookupMapboxPlace(QUEBEC)).toEqual({
      status: 'refused',
      httpStatus: 422,
      message: 'bad',
    })
  })

  it('is unavailable once the retries run out', async () => {
    stubStatuses(500, 500, 500)
    expect(await settled(lookupMapboxPlace(QUEBEC))).toEqual({ status: 'unavailable' })
  })
})

describe('lookupAddressNames', () => {
  const ID = 'mbx-tverskaya-1'

  /** One address answer in a language: the street, and the town's translations. */
  const answer = (street: string, city: string, translations: Record<string, string> = {}) => ({
    features: [
      {
        properties: {
          mapbox_id: ID,
          feature_type: 'address',
          name: street,
          context: {
            address: { name: street },
            place: {
              name: city,
              translations: Object.fromEntries(
                Object.entries(translations).map(([language, name]) => [
                  language,
                  { language, name },
                ]),
              ),
            },
          },
        },
        geometry: { coordinates: [37.6, 55.7] },
      },
    ],
  })

  const languagesOf = (url: string) => new URL(url).searchParams.get('language')

  it('names the town in every language at once, and the street per offered language', async () => {
    const fetchSpy = stubFetch((url) =>
      languagesOf(url) === 'ru'
        ? { body: answer('Тверская улица, 1', 'Москва') }
        : { body: answer('Tverskaya Street 1', 'Moscow', { de: 'Moskau', ru: 'Москва' }) },
    )

    const outcome = await settled(
      lookupAddressNames({ mapboxId: ID, cityLanguages: ['de', 'ru'], streetLanguages: ['ru'] }),
    )

    expect(outcome).toEqual({
      status: 'found',
      names: {
        en: { street: 'Tverskaya Street 1', city: 'Moscow' },
        de: { street: null, city: 'Moskau' },
        ru: { street: 'Тверская улица, 1', city: 'Москва' },
      },
    })
    const urls = fetchSpy.mock.calls.map(([url]) => new URL(String(url)))
    expect(urls.map((url) => url.searchParams.get('language'))).toEqual(['en,de,ru', 'ru'])
    expect(urls.every((url) => url.searchParams.get('q') === ID)).toBe(true)
    expect(urls.every((url) => url.searchParams.get('permanent') === 'true')).toBe(true)
  })

  it('caps the language list at the twenty Mapbox takes', async () => {
    const fetchSpy = stubFetch(() => ({ body: answer('A', 'B') }))
    const many = Array.from({ length: 25 }, (_, i) => `l${i}`)
    await settled(lookupAddressNames({ mapboxId: ID, cityLanguages: many, streetLanguages: [] }))
    expect(languagesOf(String(fetchSpy.mock.calls[0][0]))?.split(',')).toHaveLength(20)
  })

  it('falls back to English when Mapbox refuses the list', async () => {
    const fetchSpy = stubFetch((url) =>
      languagesOf(url) === 'en'
        ? { body: answer('Tverskaya Street 1', 'Moscow') }
        : { status: 422, body: { message: 'language not supported' } },
    )
    const outcome = await settled(
      lookupAddressNames({ mapboxId: ID, cityLanguages: ['hy'], streetLanguages: ['hy'] }),
    )
    expect(outcome).toEqual({
      status: 'found',
      names: { en: { street: 'Tverskaya Street 1', city: 'Moscow' } },
    })
    expect(fetchSpy.mock.calls.map(([url]) => languagesOf(String(url)))).toEqual([
      'en,hy',
      'en',
      'hy',
    ])
  })

  it('misses when the answer is another feature, and reports an outage as one', async () => {
    stubFetch(() => ({ body: { features: [{ properties: { mapbox_id: 'other' } }] } }))
    expect(
      await settled(lookupAddressNames({ mapboxId: ID, cityLanguages: [], streetLanguages: [] })),
    ).toEqual({ status: 'missed' })

    stubFetch(() => ({ status: 503, body: {} }))
    expect(
      await settled(lookupAddressNames({ mapboxId: ID, cityLanguages: [], streetLanguages: [] })),
    ).toEqual({ status: 'unavailable' })
  })
})

describe('lookupMapboxPlace names', () => {
  const ID = 'mbx-karnataka'

  /** A state answered for its own id: its name, and its translations on its own layer. */
  const state = (translations: Record<string, string>) => ({
    features: [
      {
        properties: {
          mapbox_id: ID,
          feature_type: 'region',
          name: 'Karnataka',
          context: {
            country: { name: 'India', translations: { kn: { language: 'kn', name: 'ಭಾರತ' } } },
            region: {
              name: 'Karnataka',
              translations: Object.fromEntries(
                Object.entries(translations).map(([language, name]) => [
                  language,
                  { language, name },
                ]),
              ),
            },
          },
        },
        geometry: { coordinates: [75.7, 15.0] },
      },
    ],
  })

  it('names the place itself in every locale language from one request', async () => {
    const fetchSpy = stubFetch(() => ({ body: state({ en: 'Karnataka', kn: 'ಕರ್ನಾಟಕ' }) }))
    expect(await settled(lookupMapboxPlace(ID))).toMatchObject({
      status: 'found',
      names: { en: 'Karnataka', kn: 'ಕರ್ನಾಟಕ' },
    })
    expect(fetchSpy).toHaveBeenCalledTimes(1)
    const url = new URL(String(fetchSpy.mock.calls[0][0]))
    expect(url.searchParams.get('language')?.split(',')).toContain('kn')
    expect(url.searchParams.get('q')).toBe(ID)
  })

  it('asks for every locale’s language, with none cut by the cap', async () => {
    // A cut language fails in silence: its towns come back named in English, and an import row
    // naming a town only in it is refused. Read over every request, so asking twice passes.
    const fetchSpy = stubFetch(() => ({ body: state({ en: 'Karnataka' }) }))
    await settled(lookupMapboxPlace(ID))
    const asked = fetchSpy.mock.calls.flatMap(
      ([url]) => new URL(String(url)).searchParams.get('language')?.split(',') ?? [],
    )
    expect(asked).toEqual(expect.arrayContaining(localeLanguages()))
  })

  it('keeps the languages v6 spelled well when one translation entry drifts', async () => {
    // A shape drift is global, so refusing the feature over a name would fail every
    // geocode the system makes. The drifted language is simply absent instead.
    stubFetch(() => ({
      body: {
        features: [
          {
            properties: {
              mapbox_id: ID,
              feature_type: 'region',
              name: 'Karnataka',
              context: {
                region: {
                  name: 'Karnataka',
                  translations: { kn: { language: 'kn', name: 'ಕರ್ನಾಟಕ' }, hi: 'कर्नाटक' },
                },
              },
            },
            geometry: { coordinates: [75.7, 15.0] },
          },
        ],
      },
    }))
    const outcome = await settled(lookupMapboxPlace(ID))
    expect(outcome).toMatchObject({ status: 'found', names: { en: 'Karnataka', kn: 'ಕರ್ನಾಟಕ' } })
    expect(outcome).not.toHaveProperty('names.hi')
  })

  it('names it in English alone when Mapbox refuses the list, and misses another feature', async () => {
    stubFetch((url) =>
      new URL(url).searchParams.get('language') === 'en'
        ? { body: state({}) }
        : { status: 422, body: { message: 'language not supported' } },
    )
    expect(await settled(lookupMapboxPlace(ID))).toMatchObject({
      status: 'found',
      names: { en: 'Karnataka' },
    })

    stubFetch(() => ({ body: { features: [{ properties: { mapbox_id: 'other' } }] } }))
    expect(await settled(lookupMapboxPlace(ID))).toEqual({ status: 'missed' })
  })
})
