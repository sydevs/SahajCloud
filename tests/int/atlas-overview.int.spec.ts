import type { Payload, PayloadRequest } from 'payload'

import { createLocalReq } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { SUBMISSION_MACHINE } from '@/collections/UserSubmissions/machine'
import { getAtlasAdminData } from '@/components/admin/Dashboard/AtlasAdmin/data'
import { getAtlasManagerData } from '@/components/admin/Dashboard/AtlasManager/data'
import { getAtlasRegionData } from '@/components/admin/Dashboard/AtlasRegion/data'
import type { DashboardQuery } from '@/components/admin/Dashboard/shared/model'
import { countEventsByRegion, RecordAtlasSnapshot } from '@/jobs/AtlasSnapshot/RecordAtlasSnapshot'
import { loadOpenItems } from '@/lib/atlasOverview/openItems'
import { mapPageKey } from '@/lib/clients/site'
import { withActor } from '@/lib/stateMachine/actor'

import { setLifecycleState } from '../utils/lifecycleFixtures'
import { storeInvalidEvent } from '../utils/storeInvalidEvent'
import { runTaskHandler } from '../utils/taskRunner'
import { createData, testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

const QUERY: DashboardQuery = { filter: 'all', limit: 50, page: 1, region: 0, section: 'items' }

const query_ = (overrides: Partial<DashboardQuery> = {}): DashboardQuery => ({
  ...QUERY,
  ...overrides,
})

/** ⚠ Every loader runs with `overrideAccess: false`, so a passing case is one the reader's access admits. */
describe('Atlas overview', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  type AuthManager = Awaited<ReturnType<typeof testData.authUser>>
  let regionManager: AuthManager
  let programManager: AuthManager
  let admin: Awaited<ReturnType<typeof createTestEnvironment>>['adminUser']
  let countryId: number
  let managedCityId: number
  let orphanCityId: number

  const systemReq = () =>
    ({
      context: { skipWriteGuard: true },
      headers: new Headers(),
      payload,
    }) as unknown as PayloadRequest

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    admin = env.adminUser

    const listed = await testData.createManager(payload, {
      currentProject: 'sahaj-atlas',
      name: 'Listed Manager',
      roles: [],
      type: 'manager',
    })
    const assigned = await testData.createManager(payload, {
      currentProject: 'sahaj-atlas',
      roles: [],
      type: 'manager',
    })

    const country = await payload.create({
      collection: 'regions',
      data: createData<'regions'>({
        level: 'country',
        managers: [listed.id],
        mapboxId: 'country.overview',
        label: 'Overview Country',
      }),
    })
    countryId = country.id
    const managedCity = await payload.create({
      collection: 'regions',
      data: createData<'regions'>({
        level: 'city',
        mapboxId: 'city.overview-managed',
        label: 'Managed City',
        parent: country.id,
      }),
    })
    managedCityId = managedCity.id
    // Nobody manages this city or anything above it, so it is the admin's.
    const orphanCountry = await payload.create({
      collection: 'regions',
      data: createData<'regions'>({
        level: 'country',
        mapboxId: 'country.overview-orphan',
        label: 'Orphan Country',
      }),
    })
    const orphanCity = await payload.create({
      collection: 'regions',
      data: createData<'regions'>({
        level: 'city',
        mapboxId: 'city.overview-orphan',
        label: 'Orphan City',
        parent: orphanCountry.id,
      }),
    })
    orphanCityId = orphanCity.id

    // The program manager's own listing, inside the region manager's subtree.
    const own = await testData.createEvent(payload, {
      manager: assigned.id,
      region: managedCity.id,
      title: 'Assigned program',
    })
    // ⚠ Published: `stampEventQuality` skips a draft, so only a published
    // fixture has recommendations. The stage is a fixture too — the ladder
    // reaches `urgent` over weeks, and the guard refuses a stage change naming
    // no writer.
    await payload.update({
      collection: 'events',
      context: { skipVerifyHook: true },
      data: { _status: 'published' },
      id: own.id,
    })
    await setLifecycleState({
      payload,
      collection: 'events',
      id: own.id,
      data: { verificationStage: 'urgent' },
    })

    // Another manager's listing, far enough up the ladder for a region
    // manager to be pulled into.
    const other = await testData.createManager(payload, { roles: [], type: 'manager' })
    const escalated = await testData.createEvent(payload, {
      manager: other.id,
      region: managedCity.id,
      title: 'Escalated elsewhere',
    })
    await payload.update({
      collection: 'events',
      context: { skipVerifyHook: true },
      data: { _status: 'published' },
      id: escalated.id,
    })
    await setLifecycleState({
      payload,
      collection: 'events',
      id: escalated.id,
      data: { verificationStage: 'escalated' },
    })

    // Unadopted, in the subtree. `createEvent` names the fixture's writer.
    await testData.createEvent(payload, {
      manager: null,
      region: managedCity.id,
      title: 'Unadopted listing',
      verificationStage: 'unverified',
    })

    // Verified and quiet, in the subtree: on nobody's list but "all".
    await testData.createEvent(payload, {
      manager: other.id,
      region: managedCity.id,
      title: 'Quiet listing',
    })

    // Escalated, with nobody above it at all — the admin's own row.
    const orphanEvent = await testData.createEvent(payload, {
      manager: other.id,
      region: orphanCity.id,
      title: 'Orphan escalated',
    })
    await payload.update({
      collection: 'events',
      context: { skipVerifyHook: true },
      data: { _status: 'published' },
      id: orphanEvent.id,
    })
    await setLifecycleState({
      payload,
      collection: 'events',
      id: orphanEvent.id,
      data: { verificationStage: 'urgent' },
    })

    const secondCity = await payload.create({
      collection: 'regions',
      data: createData<'regions'>({
        level: 'city',
        mapboxId: 'city.overview-second',
        label: 'Second City',
        parent: country.id,
      }),
    })
    const regionOwn = await testData.createEvent(payload, {
      manager: listed.id,
      region: secondCity.id,
      title: 'Region manager own program',
    })
    await payload.update({
      collection: 'events',
      context: { skipVerifyHook: true },
      data: { _status: 'published' },
      id: regionOwn.id,
    })

    regionManager = await testData.authUser(payload, listed)
    programManager = await testData.authUser(payload, assigned)
  })
  afterAll(async () => cleanup())

  const reqAs = (user: AuthManager | typeof admin) =>
    createLocalReq({ locale: 'en', user: { ...user, collection: 'managers' } }, payload)

  const titles = (rows: { title: string }[]) => rows.map((row) => row.title).sort()

  describe('a program manager', () => {
    it('sees every event they manage, and nothing of the region', async () => {
      const data = await getAtlasManagerData(await reqAs(programManager), QUERY)
      expect(titles(data.items.rows.docs)).toEqual(['Assigned program'])
      // Overdue places it; the recommendations ride along on the same row.
      expect(data.items.rows.docs[0]!.statuses.map((status) => status.key)).toEqual([
        'overdue',
        'recommendations',
      ])
    })

    /** `user-submissions` stays admin-only, so the tile opens the home's own list. */
    it('links the Registrations tile to the home’s Registrations section', async () => {
      const data = await getAtlasManagerData(await reqAs(programManager), QUERY)
      const tile = data.statistics.analytics.find(({ key }) => key === 'registrations')
      expect(tile?.path).toBe('?section=registrations')
    })

    /** Recommendations are advice, so they never move the meter. */
    it('counts the overdue listing against progress and the recommendations against nothing', async () => {
      const data = await getAtlasManagerData(await reqAs(programManager), QUERY)
      expect(data.items.progress).toMatchObject({ open: 1, total: 1 })
      const recommendations = await getAtlasManagerData(
        await reqAs(programManager),
        query_({ filter: 'recommendations' }),
      )
      expect(titles(recommendations.items.rows.docs)).toEqual(['Assigned program'])
    })

    /** Every event on the program home is their own, so `?filter=mine` lists them all. */
    it('lists every event under the "mine" filter', async () => {
      const data = await getAtlasManagerData(
        await reqAs(programManager),
        query_({ filter: 'mine' }),
      )
      expect(titles(data.items.rows.docs)).toEqual(['Assigned program'])
      expect(data.items.counts.mine).toBe(data.items.counts.all)
    })

    /** They may not create an event, so the home offers who to ask instead (#1140). */
    it('is offered the managers above their events, in place of creating one', async () => {
      const data = await getAtlasManagerData(await reqAs(programManager), QUERY)
      expect(data.canCreate).toBe(false)
      expect(data.regionContacts.map((contact) => [contact.name, contact.region])).toEqual([
        ['Listed Manager', 'Overview Country'],
      ])
    })

    it('is offered nobody once they may create an event themselves', async () => {
      const data = await getAtlasManagerData(await reqAs(admin), QUERY)
      expect(data.canCreate).toBe(true)
      expect(data.regionContacts).toEqual([])
    })
  })

  it('lists edits saved over a public class and not published, as optional work', async () => {
    const editor = await testData.createManager(payload, {
      currentProject: 'sahaj-atlas',
      roles: [],
      type: 'manager',
    })
    const edited = await testData.createEvent(payload, {
      _status: 'published',
      manager: editor.id,
      // Its own region, so no count below moves.
      region: (await testData.createRegion(payload)).id,
      title: 'Edited class',
    })
    const user = await testData.authUser(payload, editor)
    const row = async () => {
      const data = await getAtlasManagerData(await reqAs(user), QUERY)
      return {
        keys: data.items.rows.docs[0]!.statuses.map((status) => status.key),
        open: data.items.progress!.open,
      }
    }
    expect((await row()).keys).not.toContain('unpublished-edits')

    const save = (draft: boolean) =>
      payload.update({
        collection: 'events',
        id: edited.id,
        data: draft ? { title: 'Edited again' } : { _status: 'published' },
        draft,
      })
    await save(true)
    const pending = await row()
    expect(pending.keys).toContain('unpublished-edits')
    expect(pending.keys).not.toContain('draft')
    expect(pending.open).toBe(0)

    await save(false)
    expect((await row()).keys).not.toContain('unpublished-edits')
  })

  /** ⚠ A join carries at most its own `limit` (default 10), so every owned set comes from a query. */
  describe('a manager with more events than a join carries', () => {
    it('sees all of them', async () => {
      const busy = await testData.createManager(payload, {
        currentProject: 'sahaj-atlas',
        roles: [],
        type: 'manager',
      })
      const city = await payload.create({
        collection: 'regions',
        data: createData<'regions'>({
          level: 'city',
          mapboxId: 'city.overview-busy',
          label: 'Busy City',
          parent: countryId,
        }),
      })
      for (let index = 0; index < 13; index += 1) {
        await testData.createEvent(payload, {
          manager: busy.id,
          region: city.id,
          title: `Busy program ${index}`,
        })
      }
      const user = await testData.authUser(payload, busy)
      const data = await getAtlasManagerData(await reqAs(user), query_({ limit: 100 }))
      expect(data.items.counts.all).toBe(13)
      expect(data.items.rows.docs).toHaveLength(13)
    })
  })

  describe('a region manager', () => {
    /** The home, with the refusal narrowed away; the refusal has its own case. */
    const load = async (query: Partial<DashboardQuery> = {}) => {
      const data = await getAtlasRegionData(await reqAs(regionManager), query_(query))
      if (!data.allowed) throw new Error('expected the region home, not the refusal')
      return data
    }

    it('sees escalated listings, unadopted ones, and their own — not a quiet one', async () => {
      const data = await load()
      // The city it meets in closes the subtitle ("7:00 PM, Tuesdays, Managed City").
      const escalated = data.items.rows.docs.find((row) => row.title === 'Escalated elsewhere')!
      expect(escalated.subtitle).toMatch(/(^|, )Managed City$/)
      expect(titles(data.items.rows.docs)).toEqual([
        'Assigned program',
        'Escalated elsewhere',
        'Region manager own program',
        'Unadopted listing',
      ])
    })

    it('measures progress against every unfinished program it covers, quiet ones included', async () => {
      const data = await load({ limit: 100 })
      // Every program sits in one of the country's cities, so its children partition them.
      const programs = data.regions.docs.reduce((sum, row) => sum + row.programs, 0)
      expect(data.items.progress?.total).toBe(programs)
      expect(data.items.progress!.open).toBeLessThan(programs)
      // The header counts the subtree once, not once per level of it.
      expect(data.description).toContain(` · ${programs} events · `)
    })

    /** ⚠ A change proposal carries no region of its own, so its event places it. */
    it('shows a change proposed to an unadopted listing in its subtree', async () => {
      const [listing] = (
        await payload.find({
          collection: 'events',
          where: { label: { equals: 'Unadopted listing' } },
          limit: 1,
          overrideAccess: true,
        })
      ).docs
      await payload.create({
        collection: 'user-submissions',
        data: {
          event: listing!.id,
          proposed: { description: 'Now on Thursdays too' },
          senderEmail: 'proposer@example.com',
          type: 'proposal',
        } as never,
        overrideAccess: true,
        req: systemReq(),
      })
      const row = (await load()).items.rows.docs.find((doc) => doc.title === 'Unadopted listing')!
      expect(row.statuses.map((status) => status.key)).toContain('change-proposed')
    })

    /** ⚠ A region manager sees recommendations on their own events only. */
    it("shows recommendations on nobody else's events", async () => {
      const data = await load()
      const mine = data.items.rows.docs.find((row) => row.title === 'Region manager own program')
      const theirs = data.items.rows.docs.find((row) => row.title === 'Escalated elsewhere')
      expect(mine?.statuses.map((status) => status.key)).toContain('recommendations')
      expect(theirs?.statuses.map((status) => status.key)).not.toContain('recommendations')
      // The program manager still sees them on their own listing.
      const asProgram = await getAtlasManagerData(await reqAs(programManager), QUERY)
      expect(asProgram.items.rows.docs[0]!.statuses.map((status) => status.key)).toContain(
        'recommendations',
      )
    })

    it('offers "Your events" for the events they manage themselves', async () => {
      const data = await load({ filter: 'mine' })
      expect(titles(data.items.rows.docs)).toEqual(['Region manager own program'])
      expect(data.items.counts.mine).toBe(1)
    })

    it('scopes to one region of its own subtree', async () => {
      const data = await load({ region: managedCityId })
      expect(data.description).toMatch(/^Managed City · \d+ events? · \d+ managers?$/)
      expect(data.breadcrumbs.map((crumb) => crumb.label)).toEqual([
        'Your regions',
        'Overview Country',
        'Managed City',
      ])
    })

    /** Their own class only: the region's other classes stay their own managers' (#1069). */
    it('offers a Registrations section over the classes they run themselves', async () => {
      const data = await load({ section: 'registrations' })
      expect(data.runsEvents).toBe(true)
      expect(data.items.query.section).toBe('registrations')
      expect(data.registrations?.eventsCovered).toBe(1)
    })

    /** A section a home does not offer opens its first, so no tab is left unmarked. */
    it('offers no Registrations section to a reader who runs no class', async () => {
      const data = await getAtlasRegionData(
        await reqAs(admin),
        query_({ region: countryId, section: 'registrations' }),
      )
      if (!data.allowed) throw new Error('expected the region home, not the refusal')
      expect(data.runsEvents).toBe(false)
      expect(data.items.query.section).toBe('items')
      expect(data.registrations).toBeNull()
      const home = await getAtlasAdminData(await reqAs(admin), query_({ section: 'registrations' }))
      expect(home.items.query.section).toBe('items')
    })

    /** ⚠ `?region=` is a URL anyone can type, so the refusal carries no data at all. */
    it('refuses a region outside its subtree, and reads nothing from it', async () => {
      const data = await getAtlasRegionData(
        await reqAs(regionManager),
        query_({ region: orphanCityId }),
      )
      expect(data.allowed).toBe(false)
      expect(Object.keys(data)).toEqual(['allowed'])
    })

    it("lists the scoped region's children in the regions overview, one level only", async () => {
      await payload.create({
        collection: 'regions',
        data: createData<'regions'>({
          level: 'venue',
          mapboxId: 'venue.overview-managed',
          label: 'Managed Venue',
          parent: managedCityId,
        }),
      })
      const data = await load({ region: countryId, section: 'regions' })
      const names = data.regions.docs.map((row) => row.name)
      expect(names).toContain('Managed City')
      expect(names).not.toContain('Overview Country')
      expect(names).not.toContain('Managed Venue')
      const city = data.regions.docs.find((row) => row.name === 'Managed City')!
      // The city lists nobody itself; its cover comes from the country above.
      expect(city).toMatchObject({
        managers: { count: 0, names: [] },
        overdue: 2,
        unverified: 1,
      })
      // Healthy = managed and not overdue, over everything not finished: the
      // quiet listing alone, out of four.
      expect(city.healthy).toBe(25)
    })
  })

  describe('an admin', () => {
    const load = async (query: Partial<DashboardQuery> = {}) =>
      getAtlasAdminData(await reqAs(admin), query_(query))

    /** ⚠ Only what nobody below them covers. */
    it('sees only the listings with no region manager above them', async () => {
      const data = await load()
      expect(titles(data.items.rows.docs)).toEqual(['Orphan escalated'])
      expect(data.items.progress).toBeNull()
    })

    it('sees the new-class proposals routed nowhere or under no manager, and no others', async () => {
      const propose = (name: string, routingRegion: null | number) =>
        payload.create({
          collection: 'user-submissions',
          data: {
            proposed: { eventType: 'offline' },
            routingRegion,
            senderEmail: 'proposer@example.com',
            submissionData: [{ field: 'name', value: name }],
            type: 'proposal',
          } as never,
          overrideAccess: true,
          req: systemReq(),
        })
      await propose('Proposed nowhere', null)
      await propose('Proposed in the orphan city', orphanCityId)
      await propose('Proposed in the managed city', managedCityId)

      const adminTitles = titles((await load()).items.rows.docs)
      expect(adminTitles).toEqual(
        expect.arrayContaining(['Proposed nowhere', 'Proposed in the orphan city']),
      )
      expect(adminTitles).not.toContain('Proposed in the managed city')

      const region = await getAtlasRegionData(await reqAs(regionManager), QUERY)
      if (!region.allowed) throw new Error('expected the region home')
      expect(titles(region.items.rows.docs)).toContain('Proposed in the managed city')
    })

    /** Live tiles count what a snapshot counts, so an event with no region counts on neither. */
    it('totals the Countries rows in the Total events tile, leaving out an event with no region', async () => {
      const stray = await testData.createEvent(payload, {
        manager: admin.id,
        region: orphanCityId,
        title: 'Stray listing',
      })
      await storeInvalidEvent(payload, stray.id, { region: null })

      const data = await load({ limit: 100, section: 'regions' })
      const total = data.statistics.analytics.find((tile) => tile.key === 'programs')!
      expect(total.value).toBe(data.countries.docs.reduce((sum, row) => sum + row.programs, 0))
    })

    it('offers to add a region manager rather than to verify', async () => {
      const data = await load()
      const row = data.items.rows.docs[0]!
      expect(row.lines).toContain('No region manager')
      expect(row.action).toMatchObject({
        href: expect.stringContaining('/admin/collections/regions/'),
        label: 'Add region manager',
      })
    })

    it('lists countries only, in the countries overview', async () => {
      const data = await load({ section: 'regions' })
      const levels = new Set(data.countries.docs.map((row) => row.level))
      expect([...levels]).toEqual(['country'])
      expect(data.countries.docs.map((row) => row.name)).toContain('Orphan Country')
      const country = data.countries.docs.find((row) => row.name === 'Overview Country')!
      // Its own manager only, not those listed on the regions below it.
      expect(country.managers).toEqual({ count: 1, names: ['Listed M.'] })
    })

    it('lists a registration the spam check refused, and loses it once it is settled', async () => {
      const refused = await payload.create({
        collection: 'user-submissions',
        data: {
          senderEmail: 'spammer@example.com',
          status: 'spam',
          submissionData: [{ field: 'name', value: 'Nadia Haddad' }],
          type: 'registration',
        } as never,
        overrideAccess: true,
        req: systemReq(),
        // A refusal the screening job would have written, authored instead:
        // only `pending` opens to a write that names no writer (#1121).
        context: withActor(undefined, SUBMISSION_MACHINE, 'import'),
      })
      expect(titles((await load()).items.rows.docs)).toContain('Nadia Haddad')
      const { spamSignups } = await load()
      expect(spamSignups?.text).toMatch(/^\d+ sign-ups? filed as spam in the last 7 days$/)
      expect(decodeURIComponent(spamSignups!.href)).toContain(
        '/admin/collections/user-submissions?where[and][0][type][equals]=registration&where[and][1][status][equals]=spam',
      )

      // As the admin, because confirming a refusal is an admin's move and
      // nobody else's — a write naming no writer is refused (#1121).
      await payload.update({
        collection: 'user-submissions',
        data: { status: 'confirmed_spam' } as never,
        id: refused.id,
        overrideAccess: true,
        req: await reqAs(admin),
      })
      expect(titles((await load()).items.rows.docs)).not.toContain('Nadia Haddad')

      // Releasing it takes it off the list too: `spam` is what the list selects.
      // ⚠ And queues the delivery screening withheld, or the sign-up is never confirmed.
      await payload.update({
        collection: 'user-submissions',
        data: { status: 'pending' } as never,
        id: refused.id,
        overrideAccess: true,
        req: await reqAs(admin),
      })
      expect(titles((await load()).items.rows.docs)).not.toContain('Nadia Haddad')
      const { docs: jobs } = await payload.find({
        collection: 'payload-jobs',
        where: { taskSlug: { equals: 'deliverSubmission' } },
        overrideAccess: true,
      })
      expect(jobs.map((job) => (job.input as { submissionId?: number }).submissionId)).toContain(
        refused.id,
      )
    })

    /** ⚠ A tile with no snapshot shows no change line, never "+0". */
    it('shows no change line until a snapshot 30 days old exists', async () => {
      const before = await load()
      for (const tile of [...before.statistics.health, ...before.statistics.analytics]) {
        if (tile.key === 'registrations') continue // dated rows, not a snapshot
        expect(tile.change).toBeNull()
      }

      const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
      await runTaskHandler(RecordAtlasSnapshot, {
        context: { now: thirtyDaysAgo },
        payload,
      })
      // A snapshot of today's map: a change of zero, which is still a line.
      const after = await load()
      const verified = after.statistics.health.find((tile) => tile.key === 'verified')!
      expect(verified.change).toBe(0)
    })

    it('prunes snapshots past their 38 days, and keeps the rest', async () => {
      const day = 24 * 60 * 60 * 1000
      const now = new Date()
      const key = (daysAgo: number) =>
        `atlas-snapshot:${new Date(now.getTime() - daysAgo * day).toISOString().slice(0, 10)}`
      await payload.kv.set(key(39), {})
      await payload.kv.set(key(37), {})

      await runTaskHandler(RecordAtlasSnapshot, { context: { now }, payload })
      expect(await payload.kv.has(key(39))).toBe(false)
      expect(await payload.kv.has(key(37))).toBe(true)
      expect(await payload.kv.has(key(0))).toBe(true)
    })

    it('counts each region only for its own events, so a rollup cannot double count', async () => {
      const counts = await countEventsByRegion(await reqAs(admin))
      expect(counts[String(countryId)]).toBeUndefined()
      expect(Object.values(counts[String(managedCityId)] ?? {}).reduce((a, b) => a + b, 0)).toBe(4)
    })
  })

  /**
   * ⚠ Last in the file on purpose: these services join an admin's list, which
   * the cases above assert exactly.
   */
  describe('a service whose embed is too small to browse in (#1322)', () => {
    let managerId: number
    let narrow: number

    const host = (name: string) => `${name}.example.invalid`

    const makeService = async (name: string, label: string) =>
      (
        await testData.createClient(payload, managerId, {
          label,
          roles: ['sahaj-atlas-client'],
          site: { domain: host(name), page: '/classes', track: 'custom' },
        })
      ).id

    /**
     * The widget's own verdict, as the verifier stores it: the box it refused,
     * or no key at all where the atlas had room (`docs/rules/clients.md`).
     */
    const verify = (
      id: number,
      name: string,
      extra: { failureCount?: number; tooSmall?: { height: number; width: number } } = {},
    ) =>
      payload.update({
        collection: 'clients',
        id,
        data: {
          systemMeta: {
            pages: {
              [mapPageKey(host(name), '/classes')!]: {
                verified: {
                  domain: host(name),
                  mount: '/classes',
                  widgetVersion: 3,
                  at: '2026-11-04T07:00:00.000Z',
                  ...(extra.tooSmall ? { tooSmall: extra.tooSmall } : {}),
                },
                failureCount: extra.failureCount ?? 0,
                attempts: [{ at: '2026-11-04T07:00:00.000Z', status: 'verified' }],
                // ⚠ Months older than the render above, which is the state a
                // skipped SEO run leaves: `nextSeoCheckState` is not called, so
                // the previous snapshot and its `at` are carried forward.
                seo: {
                  at: '2026-09-01T07:00:00.000Z',
                  results: [{ route: '/', check: 'title', status: 'pass' }],
                },
              },
            },
          },
        },
        overrideAccess: true,
      })

    /** The digest's own call — the one reader of this scope (`buildDigest`). */
    const serviceItems = async () =>
      (
        await loadOpenItems({
          now: new Date(),
          overrideAccess: true,
          req: await createLocalReq({ locale: 'en' }, payload),
          scope: { managerId, role: 'service' },
        })
      ).items

    beforeAll(async () => {
      const listed = await testData.createManager(payload, {
        currentProject: 'sahaj-atlas',
        name: 'Service Manager',
        roles: [],
        type: 'manager',
      })
      managerId = listed.id
      narrow = await makeService('narrow', 'Narrow Sidebar Service')
      const roomy = await makeService('roomy', 'Roomy Service')
      await verify(narrow, 'narrow', { tooSmall: { height: 640, width: 220 } })
      await verify(roomy, 'roomy')
    })

    // ⚠ The exact list is what `roomy` is for: a verified snapshot with no
    // `tooSmall` key must produce no row at all. The wording the box reads as
    // is `open-item-status.spec.ts`', which drives the pure fold directly.
    it('lists it for its own managers, and no service whose embed fits', async () => {
      const items = await serviceItems()
      expect(titles(items.map((item) => item.row))).toEqual(['Narrow Sidebar Service'])
      expect(items[0]!.row).toMatchObject({ id: narrow, tooSmall: { height: 640, width: 220 } })
      expect(items[0]!.statuses.map((s) => s.key)).toEqual(['embed-too-small'])
      // The render that measured the box, not the stale SEO snapshot beside it.
      expect(items[0]!.row).toMatchObject({ checkedAt: '2026-11-04T07:00:00.000Z' })
    })

    it('lists it on the admin home too, where the next step is the Install tab', async () => {
      const data = await getAtlasAdminData(await reqAs(admin), query_())
      const row = data.items.rows.docs.find((doc) => doc.title === 'Narrow Sidebar Service')
      expect(row?.statuses.map((s) => s.key)).toEqual(['embed-too-small'])
      expect(row?.action?.href).toBe(`/admin/collections/clients/${narrow}/install`)
    })

    it('reports a service that has missed a check as a missing map, box and all', async () => {
      // One miss, not the three that release the region: a snapshot the check
      // could not confirm tonight is already describing a page nobody reached.
      await verify(narrow, 'narrow', { failureCount: 1, tooSmall: { height: 640, width: 220 } })
      const item = (await serviceItems())[0]!
      expect(item.statuses.map((s) => s.key)).toEqual(['map-not-found'])
    })
  })
})
