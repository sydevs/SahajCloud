/**
 * The bulk class import end to end: the `imports` upload, its access, and the
 * job that turns each CSV row into a draft class — run through the task's own
 * handler, exactly as the queue would.
 *
 * `geocodeLocation` is the one function mocked: every town the fixtures name
 * resolves to a place id, and a city region holding that id is what a row is
 * filed under. A town in `geocoder.towns` also carries its state and country,
 * which decide whether the run may create a city region for it.
 */

import type { Payload, TaskConfig } from 'payload'

import { createLocalReq } from 'payload'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import ImportResultsField from '@/components/admin/EventImport/ImportResultsField'
import { CleanupCollections } from '@/jobs/CleanupCollections/CleanupCollections'
import { recoverLostJobs } from '@/jobs/RecoverLostJobs/RecoverLostJobs'
import { ExpectedJobFailure } from '@/lib/jobs/expectedFailure'
import type { GeocodedLocation, GeocodeOutcome } from '@/lib/mapbox/geocoder'
import { isManualMapboxId } from '@/lib/mapbox/manualLocation'
import { relationId } from '@/lib/utilities/relationId'
import type { Import } from '@/payload-types'
import { failLostImports } from '@/plugins/eventImport'
import { MAX_IMPORT_ROWS } from '@/plugins/eventImport/constants'
import { buildImportTemplate } from '@/plugins/eventImport/csv/template'

import { deletedIn } from '../utils/retention'
import { markJobLost, runTaskHandler } from '../utils/taskRunner'
import { createData, testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

const geocoder = vi.hoisted(() => ({
  outcome: null as GeocodeOutcome | null,
  /** Overrides the match level, to stand for an address Mapbox placed only at the street. */
  featureType: 'address',
  /** Per town: what Mapbox calls it, and the state and country it lies in. */
  towns: {} as Record<string, { name?: string; stateId?: string; countryId: string }>,
}))

/**
 * The results table is a `'use client'` module reaching `@payloadcms/ui`, whose stylesheets this
 * node lane cannot load. Nothing here renders it: the field returns `<ImportResultsTable {...}/>`,
 * and a React element carries its props without the component being called — so the stub only
 * keeps the CSS out of the graph, and the rows asserted below are the field's own output.
 */
vi.mock('@/components/admin/EventImport/ImportResultsTable', () => ({
  ImportResultsTable: () => null,
}))

vi.mock('@/lib/mapbox/geocoder', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/mapbox/geocoder')>()),
  geocodeLocation: vi.fn(async (args: { address?: string | null; city: string }) => {
    if (geocoder.outcome) return geocoder.outcome
    return { status: 'found', location: locationFor(args.city, args.address ?? '') }
  }),
}))

function locationFor(city: string, address: string): GeocodedLocation {
  const slug = city.toLowerCase().replace(/\W+/g, '-')
  const town = geocoder.towns[city]
  return {
    mapboxId: `addr.${slug}.${address.toLowerCase().replace(/\W+/g, '-')}`,
    featureType: geocoder.featureType,
    latitude: 52.5 + slug.length / 100,
    longitude: 13.4 + address.length / 100,
    placeName: town?.name ?? city,
    placeId: `place.${slug}`,
    postcode: null,
    stateId: town?.stateId ?? null,
    countryId: town?.countryId ?? 'country.de',
    matchCode: null,
    fullAddress: null,
    names: { en: address },
  }
}

const HEADER = buildImportTemplate().split('\n')[0]!.replace(/^﻿/, '')

function classLine(cells: Record<string, string>): string {
  const row: Record<string, string> = {
    title: 'Tuesday Evening Meditation',
    eventType: 'offline',
    country: 'DE',
    city: 'Berlin',
    address: 'Oranienstraße 25',
    recurrenceType: 'WEEKLY',
    date: '2026-01-06',
    startTime: '18:30',
    weekdays: 'TU',
    ...cells,
  }
  return HEADER.split(',')
    .map((column) => row[column] ?? '')
    .join(',')
}

const csvWith = (lines: readonly string[]) =>
  Buffer.from(`${HEADER}\n${lines.join('\n')}\n`, 'utf8')

const file = (data: Buffer, name = 'classes.csv') => ({
  data,
  mimetype: 'text/csv',
  name,
  size: data.length,
})

describe('class imports', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let admin: Awaited<ReturnType<typeof testData.createManager>>
  let country: number
  let berlin: number
  let importTask: TaskConfig<'importEvents'>

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    admin = await testData.createManager(payload, { name: 'Import Admin', type: 'admin' })
    const germany = await testData.createRegion(payload, {
      label: 'Germany',
      slug: 'de',
      level: 'country',
    })
    country = germany.id
    const city = await testData.createRegion(payload, {
      label: 'Berlin',
      level: 'city',
      parent: country,
      mapboxId: 'place.berlin',
    })
    berlin = city.id
    importTask = payload.config.jobs.tasks!.find(
      (task) => task.slug === 'importEvents',
    ) as TaskConfig<'importEvents'>
  })

  afterAll(async () => {
    await cleanup()
  })

  const createImport = (
    lines: readonly string[],
    user: Awaited<ReturnType<typeof testData.createManager>> = admin,
    data: Record<string, unknown> = {},
    upload = file(csvWith(lines)),
  ) =>
    payload.create({
      collection: 'imports',
      data: createData<'imports'>({ targetRegion: country, defaultLanguages: ['de'], ...data }),
      file: upload,
      user,
      overrideAccess: false,
    })

  const run = (importId: number) => runTaskHandler(importTask, { payload, input: { importId } })

  /** The row the import's own afterChange queued, which a lost run leaves behind. */
  const queuedImportJob = async (importId: number) => {
    const { docs } = await payload.find({
      collection: 'payload-jobs',
      where: { taskSlug: { equals: 'importEvents' } },
      depth: 0,
      pagination: false,
      overrideAccess: true,
    })
    return docs.find((job) => (job.input as { importId?: number } | null)?.importId === importId)
  }

  /**
   * The field is an async function component, so calling it returns the element
   * it renders. `JSONFieldServerComponent` is a `ComponentType` union, which TS
   * will not call directly.
   */
  const renderResults = ImportResultsField as unknown as (
    props: Record<string, unknown>,
  ) => Promise<null | { props: { rows: { eventId?: number }[] } }>

  /** A request shaped as the admin panel's, for a server component to render under. */
  const reqAs = (user: Awaited<ReturnType<typeof testData.authUser>>) =>
    createLocalReq({ user: { ...user, collection: 'managers' }, locale: 'en' }, payload)

  const read = (id: number) =>
    payload.findByID({ collection: 'imports', id, depth: 0 }) as Promise<Import>

  // Read in German, the language these classes are offered in: in any other a
  // class reads its auto-title.
  const importedClasses = (importId: number) =>
    payload.find({
      collection: 'events',
      where: { importBatch: { equals: importId } },
      depth: 0,
      pagination: false,
      draft: true,
      locale: 'de',
    })

  const fieldErrorMessage = async (write: Promise<unknown>, path: string): Promise<string> => {
    try {
      await write
      throw new Error(`expected the write to be rejected on "${path}"`)
    } catch (error) {
      const data = (error as { data?: { errors?: { path: string; message: string }[] } }).data
      const match = (data?.errors ?? []).find((entry) => entry.path === path)
      if (!match) throw error
      return match.message
    }
  }

  describe('the upload', () => {
    it('is stamped with the uploader and waits for the job', async () => {
      const other = await testData.createManager(payload, { name: 'Somebody Else' })
      const created = await createImport([classLine({})], admin, { manager: other.id })
      expect(created.status).toBe('pending')
      expect(relationId(created.manager)).toBe(admin.id)
      expect(created.rows).toBeUndefined() // never readable, not even by an admin
    })

    it.each([
      ['a file that is not a CSV', 'classes.xlsx', csvWith([classLine({})]), /Upload a CSV file/],
      ['an empty file', 'classes.csv', Buffer.from(''), /no classes/],
      ['a header with no rows', 'classes.csv', csvWith([]), /no classes/],
    ])('refuses %s at upload', async (_, name, data, message) => {
      expect(
        await fieldErrorMessage(createImport([], admin, {}, file(data, name)), 'file'),
      ).toMatch(message)
    })

    it('refuses a target no import can file classes under, or none at all', async () => {
      const venue = await testData.createRegion(payload, { level: 'venue', parent: berlin })
      expect(
        await fieldErrorMessage(
          createImport([classLine({})], admin, { targetRegion: venue.id }),
          'targetRegion',
        ),
      ).toMatch(/invalid selection/)
      expect(
        await fieldErrorMessage(
          createImport([classLine({})], admin, { targetRegion: null }),
          'targetRegion',
        ),
      ).toMatch(/required/)
    })

    it('refuses a region outside a region manager’s subtree', async () => {
      const outsider = await testData.createManager(payload, { name: 'Other Country Manager' })
      await testData.createRegion(payload, {
        label: 'Elsewhere',
        slug: 'ew',
        level: 'country',
        managers: [outsider.id],
      })
      expect(
        await fieldErrorMessage(
          createImport([classLine({})], await testData.authUser(payload, outsider)),
          'targetRegion',
        ),
      ).toMatch(/invalid selection/)
    })
  })

  describe('the job', () => {
    it('creates one draft class per row, filed under the city its town names', async () => {
      const created = await createImport([
        classLine({ title: 'Beginners' }),
        classLine({
          title: 'Evening',
          address: 'Hauptstraße 1',
          startTime: '19:00',
          weekdays: 'WE',
          date: '2026-01-07',
        }),
      ])
      await run(created.id)

      const after = await read(created.id)
      // Every class it created is a draft, so there is something to review.
      expect(after.status).toBe('review')
      const { docs } = await importedClasses(created.id)
      expect(docs.map((event) => event.title).sort()).toEqual(['Beginners', 'Evening'])
      // Each row links the class it created: row 1 Beginners, row 2 Evening.
      const byId = new Map(docs.map((event) => [event.id, event.title]))
      expect(after.results?.map(({ outcome, eventId }) => [outcome, byId.get(eventId!)])).toEqual([
        ['created', 'Beginners'],
        ['created', 'Evening'],
      ])
      for (const event of docs) {
        expect(event._status).toBe('draft')
        expect(typeof event.region === 'object' ? event.region.id : event.region).toBe(berlin)
        expect(event.languages).toEqual(['de'])
        expect(event.schedule?.firstDate_tz).toBe('Europe/Berlin')
      }
    })

    /**
     * ⚠ The last step is the load-bearing one. An imported class is re-drafted
     * long after the import is done — ExpireEvents unpublishes an expired one,
     * a community denial drafts one — and reopening the import for either asks
     * a volunteer to review work that is not import work.
     */
    it('moves to completed once no draft is left, and stays there', async () => {
      const created = await createImport([
        classLine({ title: 'Publish me', startTime: '06:07' }),
        classLine({ title: 'Delete me', startTime: '06:08' }),
      ])
      await run(created.id)
      const [toPublish, toDelete] = (await importedClasses(created.id)).docs.sort(
        (a, b) => a.id - b.id,
      )
      expect((await read(created.id)).status).toBe('review')

      await payload.update({
        collection: 'events',
        id: toPublish!.id,
        data: { _status: 'published' },
        overrideAccess: true,
      })
      expect((await read(created.id)).status).toBe('review')

      await payload.delete({ collection: 'events', id: toDelete!.id, overrideAccess: true })
      expect((await read(created.id)).status).toBe('completed')

      await payload.update({
        collection: 'events',
        id: toPublish!.id,
        data: { _status: 'draft' },
        overrideAccess: true,
      })
      expect((await read(created.id)).status).toBe('completed')
    })

    it('creates the rows the uploader may write and refuses the rest, naming why', async () => {
      // Owns Germany at the upload — then, before the job runs, only Berlin.
      const hamburg = await testData.createRegion(payload, {
        label: 'Hamburg',
        level: 'city',
        parent: country,
        mapboxId: 'place.hamburg',
      })
      const narrowed = await testData.createManager(payload, { name: 'Narrowed Volunteer' })
      const germany = await payload.findByID({ collection: 'regions', id: country, depth: 0 })
      const owners = (germany.managers ?? []).map((m) => (typeof m === 'object' ? m.id : m))
      await payload.update({
        collection: 'regions',
        id: country,
        data: { managers: [...owners, narrowed.id] },
      })
      const volunteer = await testData.authUser(payload, narrowed)
      const created = await createImport(
        [
          classLine({ title: 'Allowed in Berlin', startTime: '06:09' }),
          classLine({ title: 'Refused in Hamburg', city: 'Hamburg', startTime: '06:10' }),
        ],
        volunteer,
      )
      await payload.update({ collection: 'regions', id: country, data: { managers: owners } })
      await payload.update({
        collection: 'regions',
        id: berlin,
        data: { managers: [volunteer.id] },
      })

      await run(created.id)

      const after = await read(created.id)
      expect(after.status).toBe('review')
      expect(after.results?.map(({ row, title, outcome }) => [row, title, outcome])).toEqual([
        [2, 'Allowed in Berlin', 'created'],
        [3, 'Refused in Hamburg', 'error'],
      ])
      expect(after.results?.[1]?.reasons?.[0]).toMatch(/not allowed to add classes/)
      const { docs } = await importedClasses(created.id)
      expect(docs.map((event) => relationId(event.region))).toEqual([berlin])
      expect(hamburg.id).not.toBe(berlin)
    })

    it('skips a row whose town has no city region, naming it', async () => {
      const created = await createImport([classLine({ title: 'Nowhere', city: 'Leipzig' })])
      await run(created.id)

      const after = await read(created.id)
      expect(after.status).toBe('failed')
      expect(after.results).toHaveLength(1)
      // Row 2: the spreadsheet's own line, header included.
      expect(after.results?.[0]).toMatchObject({
        row: 2,
        outcome: 'error',
        values: { title: 'Nowhere' },
      })
      expect(after.results?.[0]?.reasons?.[0]).toMatch(/no city region for "Leipzig"/)
      // What the page's "create it first" link prefills a new city with.
      expect(after.results?.[0]?.missingCity).toEqual({ name: 'Leipzig' })
    })

    it('skips a row that repeats a class already listed, linking that class', async () => {
      const first = await createImport([classLine({ title: 'Once', startTime: '06:06' })])
      await run(first.id)
      const [original] = (await importedClasses(first.id)).docs
      const again = await createImport([classLine({ title: 'Twice', startTime: '06:06' })])
      await run(again.id)

      const after = await read(again.id)
      expect(after.status).toBe('failed')
      expect(after.results).toHaveLength(1)
      expect(after.results?.[0]).toMatchObject({
        outcome: 'duplicate',
        // The class's English label: offered in German alone, it is the auto-title.
        duplicateOf: { eventId: original!.id, title: 'Morning Meditation at Oranienstraße 25' },
      })
      expect((await importedClasses(again.id)).totalDocs).toBe(0)
    })

    it('skips a row that repeats an earlier row of the same file', async () => {
      const created = await createImport([
        classLine({ title: 'Twin one', startTime: '06:01' }),
        classLine({ title: 'Twin two', startTime: '06:01' }),
      ])
      await run(created.id)
      const after = await read(created.id)
      expect(after.results?.map(({ row, outcome }) => [row, outcome])).toEqual([
        [2, 'created'],
        [3, 'duplicate'],
      ])
      expect(after.results?.[1]?.duplicateOf).toEqual({ row: 2 })
    })

    it('keeps every class around a blank row, with the lines the spreadsheet shows', async () => {
      const blank = HEADER.split(',')
        .map(() => '')
        .join(',')
      const created = await createImport([
        classLine({ title: 'Before blank', startTime: '06:02' }),
        blank,
        classLine({ title: 'After blank', startTime: '06:03' }),
      ])
      await run(created.id)
      const after = await read(created.id)
      expect(after.results?.map(({ row, title }) => [row, title])).toEqual([
        [2, 'Before blank'],
        [4, 'After blank'],
      ])
    })

    it('opens no manager account for a row that is skipped', async () => {
      const created = await createImport([
        classLine({
          title: 'Skipped with manager',
          city: 'Leipzig',
          managerEmail: 'never.opened@example.org',
        }),
      ])
      await run(created.id)
      const { totalDocs } = await payload.count({
        collection: 'managers',
        where: { email: { equals: 'never.opened@example.org' } },
      })
      expect(totalDocs).toBe(0)
    })

    it('refuses a town outside a city target instead of filing it there', async () => {
      const created = await createImport(
        [classLine({ title: 'Elsewhere', city: 'Hamburg' })],
        admin,
        {
          targetRegion: berlin,
        },
      )
      await run(created.id)
      const after = await read(created.id)
      expect(after.results?.[0]?.reasons?.[0]).toMatch(/"Hamburg" is not in Berlin/)
    })

    it('imports an address placed only at the street, without an address id', async () => {
      geocoder.featureType = 'street'
      try {
        const created = await createImport([
          classLine({ title: 'Street only', startTime: '06:04' }),
        ])
        await run(created.id)
        const [event] = (await importedClasses(created.id)).docs
        expect(event!.address?.mapboxId ?? null).toBeNull()
      } finally {
        geocoder.featureType = 'address'
      }
    })

    it('places a class at the file’s own point when the import trusts it', async () => {
      const point = { latitude: '52.4993', longitude: '13.4189' }
      const trusted = await createImport(
        [classLine({ title: 'Trusted point', startTime: '06:05', ...point })],
        admin,
        { trustCoordinates: true },
      )
      const ignored = await createImport([
        classLine({ title: 'Ignored point', startTime: '06:21', ...point }),
      ])
      await run(trusted.id)
      await run(ignored.id)

      const [placed] = (await importedClasses(trusted.id)).docs
      expect(placed!.address).toMatchObject({ latitude: 52.4993, longitude: 13.4189 })
      expect(isManualMapboxId(placed!.address?.mapboxId)).toBe(true)
      const [looked] = (await importedClasses(ignored.id)).docs
      expect(looked!.address?.latitude).not.toBe(52.4993)
      expect(isManualMapboxId(looked!.address?.mapboxId)).toBe(false)
    })

    it('reports a bad column in the volunteer’s words', async () => {
      const created = await createImport([classLine({ title: 'Bad time', startTime: 'six' })])
      await run(created.id)
      const after = await read(created.id)
      expect(after.results?.[0]?.reasons?.join(' ')).toMatch(/startTime must be HH:MM/)
    })

    /**
     * ⚠ Pins `validate.ts`'s use of `beforeChangeTraverseFields`, which `payload`
     * exports but does not document: a draft create skips validation, so this
     * pass is the only thing that refuses these values before the publish.
     */
    it('refuses what the Events fields refuse, under the column that held it', async () => {
      const created = await createImport([
        classLine({ title: 'x'.repeat(101), startTime: '07:00' }),
        classLine({ title: 'Bare website', website: 'www.example.org', startTime: '07:30' }),
        classLine({ title: 'Bad contact', contactEmail: 'not-an-email', startTime: '08:00' }),
        classLine({ title: 'Bad language', languages: 'xx', startTime: '08:30' }),
        classLine({ title: 'Late end', endTime: '08:00', startTime: '09:00' }),
        classLine({ title: 'Long gap', interval: '100', startTime: '09:30' }),
        classLine({ title: 'Valid', startTime: '10:00' }),
      ])
      await run(created.id)
      const after = await read(created.id)
      const reasons = Object.fromEntries(
        (after.results ?? []).map(({ title, reasons = [] }) => [
          title.slice(0, 12),
          reasons.join('; '),
        ]),
      )
      expect(reasons).toMatchObject({
        xxxxxxxxxxxx: expect.stringMatching(/^title: /),
        'Bare website': expect.stringMatching(/^website: /),
        'Bad contact': expect.stringMatching(/^contactEmail: /),
        'Bad language': expect.stringMatching(/^languages: /),
        'Late end': expect.stringMatching(/^endTime: End time must be after start time/),
        'Long gap': expect.stringMatching(/^interval: /),
        Valid: '',
      })
      expect((await importedClasses(created.id)).docs.map(({ title }) => title)).toEqual(['Valid'])
    })

    // ⚠ The budget is deliberately several times the observed cost (154–296 s across CI runs, and
    // one runner ran every int file 1.33x slower again): overflowing it is unrecoverable, not
    // merely red. The abandoned attempt still finishes its creates, so the retry re-imports 500
    // rows `findDuplicateClass` now refuses, creates nothing, and reports `failed`, not `review`.
    it(
      'imports a file at the row limit, every row a class with its line',
      { timeout: 900_000 },
      async () => {
        const lines = Array.from({ length: MAX_IMPORT_ROWS }, (_, at) => {
          const minutes = 6 * 60 + at
          const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
          return classLine({
            title: `Limit class ${at + 1}`,
            address: 'Limitstraße 1',
            startTime: time,
          })
        })
        const created = await createImport(lines)
        const started = Date.now()
        await run(created.id)
        const seconds = (Date.now() - started) / 1000

        const after = await read(created.id)
        expect(after.status).toBe('review')
        expect(after.results).toHaveLength(MAX_IMPORT_ROWS)
        expect(
          after.results?.every(({ outcome, eventId }) => outcome === 'created' && eventId),
        ).toBe(true)
        expect(after.results?.at(-1)).toMatchObject({
          row: MAX_IMPORT_ROWS + 1,
          title: `Limit class ${MAX_IMPORT_ROWS}`,
        })
        expect((await importedClasses(created.id)).totalDocs).toBe(MAX_IMPORT_ROWS)
        // Logged, not asserted: CI machines vary. The geocoder is stubbed, so this
        // is the CMS's own cost per row.
        console.info(`${MAX_IMPORT_ROWS}-row import ran in ${seconds.toFixed(1)}s`)
      },
    )

    it('links a manager by email, creating the account when none exists', async () => {
      const created = await createImport([
        classLine({
          title: 'Coordinated',
          address: 'Kastanienallee 7',
          startTime: '10:00',
          managerEmail: 'anna.new@example.org',
          managerName: 'Anna',
        }),
      ])
      await run(created.id)
      const [event] = (await importedClasses(created.id)).docs
      const managerId = typeof event!.manager === 'object' ? event!.manager?.id : event!.manager
      const manager = await payload.findByID({ collection: 'managers', id: managerId!, depth: 0 })
      expect(manager.email).toBe('anna.new@example.org')
      expect(manager.type).toBe('manager')
      expect(event!.verificationStage).toBe('verified')
    })

    it('fails the whole import, not the rows, when the geocoder is down', async () => {
      geocoder.outcome = { status: 'unavailable' }
      try {
        const created = await createImport([classLine({ title: 'Later' })])
        // An outage, so not an expected failure: the job capture sends it at `error`.
        const failure = await run(created.id).catch((error: unknown) => error)
        expect(failure).toBeInstanceOf(Error)
        expect(failure).not.toBeInstanceOf(ExpectedJobFailure)
        expect(String(failure)).toMatch(/did not answer/)
        const after = await read(created.id)
        expect(after.status).toBe('failed')
        expect(after.error).toMatch(/did not answer/)
      } finally {
        geocoder.outcome = null
      }
    })
  })

  describe('the city regions a run creates', () => {
    let india: number
    let karnataka: number

    beforeAll(async () => {
      india = (
        await testData.createRegion(payload, {
          label: 'India',
          slug: 'india-import',
          level: 'country',
          mapboxId: 'country.in',
        })
      ).id
      karnataka = (
        await testData.createRegion(payload, {
          label: 'Karnataka',
          slug: 'karnataka-import',
          level: 'region',
          parent: india,
          mapboxId: 'state.ka',
        })
      ).id
      const inKarnataka = { stateId: 'state.ka', countryId: 'country.in' }
      geocoder.towns = {
        Mysuru: { name: 'Mysore', ...inKarnataka },
        Hubballi: inKarnataka,
        Hampi: inKarnataka,
        Bidar: inKarnataka,
        Preview: inKarnataka,
        Gokarna: inKarnataka,
        Kochi: { stateId: 'state.kl', countryId: 'country.in' },
        Panaji: { stateId: 'state.ga', countryId: 'country.in' },
      }
    })

    afterAll(() => {
      geocoder.towns = {}
    })

    // Each class its own start time, so none repeats another as a duplicate.
    let minute = 0
    const nextTime = () => `07:${String(++minute).padStart(2, '0')}`
    const indianLine = (cells: Record<string, string>) =>
      classLine({ country: 'IN', address: 'Temple Road 1', ...cells })

    const cityHolding = async (placeId: string) => {
      const { docs } = await payload.find({
        collection: 'regions',
        where: { mapboxId: { equals: placeId } },
        depth: 0,
      })
      return docs[0]
    }

    it('creates the city a town needs once, as Mapbox names it, and lists it', async () => {
      const created = await createImport(
        [
          indianLine({ title: 'Mysore one', city: 'Mysuru', startTime: nextTime() }),
          indianLine({ title: 'Mysore two', city: 'Mysuru', startTime: nextTime() }),
        ],
        admin,
        { targetRegion: karnataka },
      )
      await run(created.id)

      const city = await cityHolding('place.mysuru')
      expect(city).toMatchObject({ name: 'Mysore', level: 'city', slug: 'mysore' })
      expect(relationId(city!.parent)).toBe(karnataka)
      const after = await read(created.id)
      expect(after.status).toBe('review')
      expect(after.createdRegions).toEqual([
        {
          regionId: city!.id,
          name: 'Mysore',
          parentName: 'Karnataka',
          rows: [2, 3],
        },
      ])
      const { docs } = await importedClasses(created.id)
      expect(docs.map((event) => relationId(event.region))).toEqual([city!.id, city!.id])
      expect(after.results?.map(({ regionId }) => regionId)).toEqual([city!.id, city!.id])

      // Listed on the import page beside its classes, as it stands now.
      const rendered = (await renderResults({
        clientField: { label: 'Results' },
        id: created.id,
        path: 'results',
        req: await reqAs(await testData.authUser(payload, admin)),
      })) as null | { props: { regions: unknown[] } }
      expect(rendered?.props.regions).toEqual([
        {
          id: city!.id,
          name: 'Mysore',
          removed: false,
          created: { parentName: 'Karnataka', classes: 2 },
        },
      ])
    })

    it('files a city under its state when the target is the country, else under the country', async () => {
      const created = await createImport(
        [
          indianLine({
            title: 'In a state the Atlas holds',
            city: 'Hubballi',
            startTime: nextTime(),
          }),
          indianLine({ title: 'In a state it does not', city: 'Kochi', startTime: nextTime() }),
        ],
        admin,
        { targetRegion: india },
      )
      await run(created.id)
      expect(relationId((await cityHolding('place.hubballi'))!.parent)).toBe(karnataka)
      expect(relationId((await cityHolding('place.kochi'))!.parent)).toBe(india)
    })

    it('creates no city for a town outside the target, skipping the row as before', async () => {
      const created = await createImport(
        [indianLine({ title: 'Goa class', city: 'Panaji', startTime: nextTime() })],
        admin,
        { targetRegion: karnataka },
      )
      await run(created.id)
      const after = await read(created.id)
      expect(after.results?.[0]?.reasons).toEqual([
        'no city region for "Panaji" under Karnataka — create it first',
      ])
      expect(after.results?.[0]?.missingCity).toEqual({ name: 'Panaji' })
      expect(after.results?.[0]?.regionId).toBeUndefined()
      expect(await cityHolding('place.panaji')).toBeUndefined()
      expect(after.createdRegions).toEqual([])
    })

    it('creates it as the uploader, qualifying a slug another region holds', async () => {
      await testData.createRegion(payload, {
        label: 'Hampi',
        slug: 'hampi',
        level: 'country',
        mapboxId: 'country.hampi-namesake',
      })
      const owner = await testData.createManager(payload, { name: 'Karnataka Manager' })
      await payload.update({ collection: 'regions', id: karnataka, data: { managers: [owner.id] } })
      const created = await createImport(
        [indianLine({ title: 'Hampi class', city: 'Hampi', startTime: nextTime() })],
        await testData.authUser(payload, owner),
        { targetRegion: karnataka },
      )
      await run(created.id)
      expect(await cityHolding('place.hampi')).toMatchObject({ slug: 'hampi-karnataka' })
      expect((await read(created.id)).results?.[0]?.outcome).toBe('created')
    })

    it('qualifies the slug of a town named like a route word', async () => {
      const created = await createImport(
        [indianLine({ title: 'Preview class', city: 'Preview', startTime: nextTime() })],
        admin,
        { targetRegion: karnataka },
      )
      await run(created.id)
      expect(await cityHolding('place.preview')).toMatchObject({ slug: 'preview-karnataka' })
    })

    it('rolls back the city and manager a row opened when its class is refused', async () => {
      const created = await createImport(
        [
          indianLine({
            title: 'Refused in Gokarna',
            city: 'Gokarna',
            contactEmail: 'not-an-email',
            managerEmail: 'rolled.back@example.org',
            startTime: nextTime(),
          }),
        ],
        admin,
        { targetRegion: karnataka },
      )
      await run(created.id)
      const after = await read(created.id)
      expect(after.results?.[0]?.reasons?.[0]).toMatch(/^contactEmail: /)
      expect(after.createdRegions).toEqual([])
      expect(await cityHolding('place.gokarna')).toBeUndefined()
      const { totalDocs } = await payload.count({
        collection: 'managers',
        where: { email: { equals: 'rolled.back@example.org' } },
      })
      expect(totalDocs).toBe(0)
    })

    it('skips a town whose city is already held outside the target', async () => {
      await testData.createRegion(payload, {
        label: 'Bidar',
        level: 'city',
        parent: country,
        mapboxId: 'place.bidar',
      })
      const created = await createImport(
        [indianLine({ title: 'Bidar class', city: 'Bidar', startTime: nextTime() })],
        admin,
        { targetRegion: karnataka },
      )
      await run(created.id)
      expect((await read(created.id)).results?.[0]?.reasons?.[0]).toMatch(
        /the city region "Bidar" already exists outside Karnataka/,
      )
    })
  })

  describe('an import that can no longer run', () => {
    it('fails as expected when its target region is gone', async () => {
      const gone = await testData.createRegion(payload, {
        label: 'Gone Land',
        slug: 'gone-land',
        level: 'country',
      })
      const created = await createImport([classLine({ title: 'Orphaned' })], admin, {
        targetRegion: gone.id,
      })
      await payload.delete({ collection: 'regions', id: gone.id, overrideAccess: true })

      await expect(run(created.id)).rejects.toBeInstanceOf(ExpectedJobFailure)
      expect((await read(created.id)).error).toMatch(/target region no longer exists/)
    })

    it('fails as expected when the import itself was deleted before it ran', async () => {
      const created = await createImport([classLine({ title: 'Withdrawn' })])
      await payload.delete({ collection: 'imports', id: created.id, overrideAccess: true })
      const logged = vi.spyOn(payload.logger, 'error')

      try {
        await expect(run(created.id)).rejects.toBeInstanceOf(ExpectedJobFailure)
        // No row is left to mark, so nothing tries to, and nothing logs that it could not.
        expect(logged).not.toHaveBeenCalled()
      } finally {
        logged.mockRestore()
      }
    })

    /**
     * The run never reaches the task's own `catch`, so nothing in the import
     * plugin marks the row. The stale-job sweep is what does, and `status` is
     * closed to every writer, so there is no retry a volunteer could reach.
     */
    it('fails when the sweep cancels a run that was lost with its container', async () => {
      const created = await createImport([classLine({ title: 'Interrupted', startTime: '06:11' })])
      const job = (await queuedImportJob(created.id))!
      await markJobLost(payload, job.id)

      expect(await recoverLostJobs(payload)).toBeGreaterThan(0)

      const after = await read(created.id)
      expect(after.status).toBe('failed')
      expect(after.error).toMatch(/Upload the file again/)
      expect(
        await payload.findByID({ collection: 'payload-jobs', id: job.id, overrideAccess: true }),
      ).toMatchObject({ hasError: true, processing: false })
    })

    /**
     * ⚠ The sweep reads its rows before it cancels them, so a run can land in
     * between — and this notice would then replace a real result.
     */
    it('leaves an import whose run landed after all', async () => {
      const created = await createImport([classLine({ title: 'Landed', startTime: '06:12' })])
      const job = (await queuedImportJob(created.id))!
      await run(created.id)
      expect((await read(created.id)).status).toBe('review')

      await failLostImports(payload, [job])

      expect((await read(created.id)).status).toBe('review')
    })

    it('fails as expected when its uploader is no longer active', async () => {
      const leaver = await testData.createManager(payload, { name: 'Leaver', type: 'admin' })
      const created = await createImport([classLine({ title: 'Left Behind' })], leaver)
      await payload.update({
        collection: 'managers',
        id: leaver.id,
        data: { type: 'inactive' },
        overrideAccess: true,
      })

      await expect(run(created.id)).rejects.toBeInstanceOf(ExpectedJobFailure)
      expect((await read(created.id)).error).toMatch(/no longer active/)
    })
  })

  describe('access', () => {
    it('lists Event Imports for a region manager, and refuses a manager who is listed nowhere', async () => {
      const lister = await testData.createManager(payload, { name: 'Lister' })
      await testData.createRegion(payload, {
        label: 'Listerland',
        slug: 'll',
        level: 'country',
        managers: [lister.id],
      })
      const hidden = payload.collections.imports.config.admin.hidden as (args: {
        user: unknown
      }) => boolean
      expect(hidden({ user: await testData.authUser(payload, lister) })).toBe(false)

      const unlisted = await testData.createManager(payload, { name: 'Listed nowhere' })
      expect(hidden({ user: unlisted })).toBe(true)
      await expect(createImport([classLine({})], unlisted)).rejects.toThrow()
    })

    it('shows a manager the imports into their regions, whoever uploaded them', async () => {
      const listed = await testData.createManager(payload, { name: 'Austria Manager' })
      const austria = await testData.createRegion(payload, {
        label: 'Austria',
        slug: 'at',
        level: 'country',
        managers: [listed.id],
      })
      const owner = await testData.authUser(payload, listed)
      const mine = await createImport([classLine({})], owner, { targetRegion: austria.id })
      const colleagues = await createImport([classLine({})], admin, { targetRegion: austria.id })
      await createImport([classLine({})], admin)

      const seen = await payload.find({
        collection: 'imports',
        user: owner,
        overrideAccess: false,
        depth: 0,
        pagination: false,
        sort: 'id',
      })
      expect(seen.docs.map((doc) => doc.id)).toEqual([mine.id, colleagues.id])
    })

    it('opens the create form on the region a Regions page links it to', () => {
      const field = payload.collections.imports.config.fields.find(
        (candidate) => 'name' in candidate && candidate.name === 'targetRegion',
      ) as {
        defaultValue: (args: {
          req: { payloadAPI: 'local'; query: Record<string, unknown> }
        }) => unknown
      }
      expect(
        field.defaultValue({
          req: { payloadAPI: 'local', query: { targetRegion: String(berlin) } },
        }),
      ).toBe(berlin)
    })

    /**
     * The results field is a server component, so it renders on every `form-state` request too —
     * and that request carries its own `data` and names its own `id`, past nothing but
     * `canAccessAdmin` (#1126). It reads each named class with `overrideAccess: true`, populating
     * the manager's name and email, so the rows must come off the stored row, not the posted one.
     */
    it('builds its results from the stored row, never the posted form data', async () => {
      // Its own class line: a repeat of the shared fixture imports as a
      // duplicate and creates nothing, leaving the assertion below with no row.
      // ⚠ No cell may hold a comma — `classLine` joins rather than quotes, so
      // one shifts every later column and the row fails validation instead.
      const created = await createImport(
        [classLine({ title: 'Gate probe stored results', startTime: '19:45' })],
        admin,
      )
      await run(created.id)
      const stored = await read(created.id)
      const [mine] = (await importedClasses(created.id)).docs

      const foreign = await testData.createManager(payload, { name: 'Foreign Manager' })
      const secret = await testData.createEvent(payload, {
        title: 'A class in nobody else’s import',
        manager: foreign.id,
      })
      // What a crafted `form-state` body would carry: this import's id, and a
      // results array naming a class it never created.
      const forged = {
        id: created.id,
        results: [{ row: 1, outcome: 'created', eventId: secret.id, title: 'forged' }],
      }

      const rendered = await renderResults({
        clientField: { label: 'Results' },
        data: forged,
        id: created.id,
        path: 'results',
        req: await reqAs(await testData.authUser(payload, admin)),
      })

      expect(rendered?.props.rows.map((row) => row.eventId)).toEqual([mine.id])
      expect(rendered?.props.rows.map((row) => row.eventId)).not.toContain(secret.id)
      expect(stored.results).toHaveLength(1)
    })

    it('renders no results for a manager who may not open the import', async () => {
      const created = await createImport(
        [classLine({ title: 'Gate probe refused read', startTime: '20:15' })],
        admin,
      )
      await run(created.id)
      const named = await testData.createEvent(payload, { title: 'Named by the forged body' })
      const unlisted = await testData.createManager(payload, { name: 'Not On This Region' })

      // Carrying results, so rendering nothing is the refused read rather than
      // an empty `data` every implementation would render as nothing.
      const body = {
        clientField: { label: 'Results' },
        data: {
          id: created.id,
          results: [{ row: 1, outcome: 'created', eventId: named.id, title: 'forged' }],
        },
        id: created.id,
        path: 'results',
      }

      expect(
        await renderResults({
          ...body,
          req: await reqAs(await testData.authUser(payload, unlisted)),
        }),
      ).toBeNull()

      // The same body as an admin renders the import's own row, so the refusal
      // above is this manager's access and not the body.
      const allowed = await renderResults({
        ...body,
        req: await reqAs(await testData.authUser(payload, admin)),
      })
      expect(allowed?.props.rows).toHaveLength(1)
    })

    it('refuses a published API client, since imports sit in no project', async () => {
      const clientDoc = await testData.createClient(payload, admin.id, {
        label: 'Atlas Widget Key',
        roles: ['sahaj-atlas-client'],
      })
      await expect(
        payload.find({
          collection: 'imports',
          user: {
            id: clientDoc.id,
            collection: 'clients',
            enabled: true,
            roles: ['sahaj-atlas-client'],
          } as never,
          overrideAccess: false,
        }),
      ).rejects.toThrow()
    })
  })

  describe('the sweep', () => {
    it('deletes an import past the retention window and nothing newer', async () => {
      const old = await createImport([classLine({})])
      const fresh = await createImport([classLine({})])
      await payload.db.updateOne({
        collection: 'imports',
        id: old.id,
        data: { updatedAt: '2020-01-01T00:00:00.000Z' },
      })

      const dry = await runTaskHandler(CleanupCollections, {
        payload,
        input: { dryRun: true, collection: 'imports' },
      })
      expect(deletedIn(dry, 'imports')).toBe(1)
      expect(await read(old.id)).toBeTruthy()

      const real = await runTaskHandler(CleanupCollections, {
        payload,
        input: { collection: 'imports' },
      })
      expect(deletedIn(real, 'imports')).toBe(1)
      await expect(read(old.id)).rejects.toThrow()
      expect((await read(fresh.id)).id).toBe(fresh.id)
    })
  })
})
