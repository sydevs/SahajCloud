import type { Payload, PayloadRequest } from 'payload'

import fs from 'fs'
import path from 'path'

import { getAccessResults } from 'payload'
import { describe, it, beforeAll, afterAll, expect, vi } from 'vitest'

import { submissionRoutingRegionId } from '@/collections/UserSubmissions/lifecycle/mergeProposal'
import { serverEnv } from '@/lib/env'
import { mintLivePreviewToken } from '@/lib/livePreview/token'
import { PREVIEW_SECRET_HEADER, resolveLivePreviewHook } from '@/lib/utilities/previewSecret'
import { relationId } from '@/lib/utilities/relationId'
import type { Event, Meditation, Region } from '@/payload-types'
import { bypassPermissions, hasAnyPermission, hasPermission, virtualRoles } from '@/plugins/access'
import { PROPOSAL_REGION_PATHS } from '@/plugins/access/accessConfigs'
import { filterAvailableLocales } from '@/plugins/access/filterAvailableLocales'
import { isLocaleScopedCollection } from '@/plugins/access/localeScopedWrites'
import { isRegionSubtreeCollection } from '@/plugins/access/regionSubtreeAccess'
import type { ContentSlug } from '@/plugins/access/types'
import { createSession } from '@/plugins/login'

import { setLifecycleState } from '../utils/lifecycleFixtures'
import { createRestClientAs, type RestClient } from '../utils/restRequest'
import { placePages } from '../utils/servicePages'
import { storeInvalidEvent } from '../utils/storeInvalidEvent'
import {
  createData,
  createTestLexicalContent,
  testData,
  type FixtureOverrides,
} from '../utils/testData'
import { createTestEnvironment, idOnlySelect } from '../utils/testHelpers'

/**
 * Region fixture data — the whole doc, loosely: every field optional at every
 * depth, but each one that *is* passed checked against the real collection.
 * Replaces the `Record<string, unknown>` these helpers used to take, which is
 * how `level: 'center'` survived the rename to `venue` and surfaced only as a
 * CI runtime failure.
 *
 * As of #606 Phase 2 this is a live guard, not just editor feedback:
 * `tsconfig.test.json` covers `tests/**`, so `pnpm typecheck:tests` reads this
 * file and a stale enum literal fails in seconds rather than 7 minutes into the
 * int lane.
 */
type RegionFixture = FixtureOverrides<Region>

/** A manager fixture; `testData.createManager` already attaches `collection`. */
type ManagerFixture = Awaited<ReturnType<typeof testData.createManager>>

const SAMPLE_FILES_DIR = path.join(__dirname, '../files')

vi.mock('@/lib/lectures/nirmalaVidyaApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/lib/lectures/nirmalaVidyaApi')>()
  return {
    extractVimeoId: vi.fn(original.extractVimeoId),
    fetchNirmalaVidyaVideo: vi.fn().mockResolvedValue({
      title: 'Test Lecture from Nirmala Vidya',
      thumbnailUrl: 'https://example.com/metadata-thumb.jpg',
      hlsUrl: 'https://example.com/stream.m3u8',
      subtitles: [],
      duration: null,
    }),
  }
})

/**
 * A request as live preview makes one: a client key plus a short-lived token
 * this service issued, forwarded in `x-sahajcloud-preview-secret`.
 *
 * ⚠ **`resolveLivePreviewHook` is awaited here on purpose.** In a real request
 * Payload runs it as the first `beforeOperation` hook, before access resolves,
 * and the gates read the verdict it stamps. A helper that only set the header
 * would leave the verdict unstamped and every "trusted preview" case would
 * quietly assert the *published* path instead — which is what failing closed
 * means, and is not what these cases are for.
 */
async function createTrustedPreviewRequest(
  payload: Payload,
  user: PayloadRequest['user'],
): Promise<PayloadRequest> {
  const headers = new Headers()
  const token = await mintLivePreviewToken(serverEnv.LIVE_PREVIEW_SIGNING_KEY)
  headers.set(PREVIEW_SECRET_HEADER, token ?? 'no-key-configured')

  const req = {
    payload,
    user,
    locale: 'en',
    context: {},
    headers: headers as PayloadRequest['headers'],
  } as PayloadRequest

  await resolveLivePreviewHook({ req })

  return req
}

describe('Role-Based Access Control', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  /** The whole environment, for the suites that drive the real REST pipeline. */
  let env: Awaited<ReturnType<typeof createTestEnvironment>>

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup
    env = testEnv
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('Access Control Functions', () => {
    it('grants admin role full access to all collections', () => {
      const adminUser = testData.dummyUser('managers', {
        id: 1,
        type: 'admin' as const,
      })

      // Admin should have access to everything
      expect(
        hasPermission(
          { user: adminUser, collection: 'meditations', operation: 'create' },
          bypassPermissions,
        ),
      ).toBe(true)
      expect(
        hasPermission(
          { user: adminUser, collection: 'managers', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(true)
      expect(
        hasPermission(
          { user: adminUser, collection: 'clients', operation: 'update' },
          bypassPermissions,
        ),
      ).toBe(true)
    })

    it('restricts translator to translate permission only', () => {
      // Permissions are computed from roles, not explicitly set
      const translatorUser = testData.dummyUser('managers', {
        id: 3,
        roles: { en: ['web-translator'] },
      })

      // Should have read access
      expect(
        hasPermission(
          { user: translatorUser, locale: 'en', collection: 'pages', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(true)

      // Should have translate access with localized field
      expect(
        hasPermission(
          {
            user: translatorUser,
            locale: 'en',
            collection: 'pages',
            operation: 'update',
            field: { localized: true },
          },
          bypassPermissions,
        ),
      ).toBe(true)

      // Should NOT have update access for non-localized fields
      expect(
        hasPermission(
          {
            user: translatorUser,
            locale: 'en',
            collection: 'pages',
            operation: 'update',
            field: { localized: false },
          },
          bypassPermissions,
        ),
      ).toBe(false)

      // Should NOT have update access for fields without explicit localized property
      // (implicitly non-localized in PayloadCMS)
      expect(
        hasPermission(
          {
            user: translatorUser,
            locale: 'en',
            collection: 'pages',
            operation: 'update',
            field: {},
          },
          bypassPermissions,
        ),
      ).toBe(false)

      // Should NOT have update access for fields with undefined localized
      expect(
        hasPermission(
          {
            user: translatorUser,
            locale: 'en',
            collection: 'pages',
            operation: 'update',
            field: { localized: undefined },
          },
          bypassPermissions,
        ),
      ).toBe(false)

      // Should NOT have create permission
      expect(
        hasPermission(
          { user: translatorUser, locale: 'en', collection: 'pages', operation: 'create' },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    it('blocks inactive users', () => {
      const inactiveUser = testData.dummyUser('managers', {
        id: 4,
        type: 'inactive' as const,
      })

      expect(
        hasPermission(
          { user: inactiveUser, collection: 'meditations', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    it('blocks API clients from delete operations', () => {
      // Permissions are computed from roles, not explicitly set
      const clientUser = testData.dummyUser('clients', {
        id: 5,
        roles: ['wemeditate-web-client'],
      })

      // Read should work
      expect(
        hasPermission(
          { user: clientUser, collection: 'meditations', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(true)

      // Delete should be blocked even with permission
      expect(
        hasPermission(
          { user: clientUser, collection: 'meditations', operation: 'delete' },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    it('grants managers implicit read access with roles', () => {
      // Permissions are computed from roles, not explicitly set
      const managerUser = testData.dummyUser('managers', {
        id: 6,
        roles: { en: ['web-translator'] },
      })

      // Implicit read of what the role's project names
      expect(
        hasPermission(
          { user: managerUser, locale: 'en', collection: 'narrators', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(true)
    })
  })

  describe('Document-Level Manager Access', () => {
    // A manager (type: 'manager') with no roles — relies purely on being listed
    // on a document (or an ancestor) for access.
    const managerUser = (m: ManagerFixture) => ({ ...m, collection: 'managers' as const })

    describe('Pages — direct managers ("Page Editors")', () => {
      it('lets a listed manager with no roles read + update the page', async () => {
        const editor = await testData.createManager(payload, { name: 'Page Editor', roles: [] })
        const page = await testData.createPage(payload, {
          title: 'Editable Page',
          managers: [editor.id],
        })

        const read = await payload.findByID({
          collection: 'pages',
          id: page.id,
          user: managerUser(editor),
          overrideAccess: false,
        })
        expect(read.id).toBe(page.id)

        const updated = await payload.update({
          collection: 'pages',
          id: page.id,
          data: { title: 'Edited By Page Editor' },
          user: managerUser(editor),
          overrideAccess: false,
        })
        expect(updated.title).toBe('Edited By Page Editor')
      })

      it('scopes a listed manager to only the pages they manage', async () => {
        const editor = await testData.createManager(payload, { name: 'Scoped Editor', roles: [] })
        const mine = await testData.createPage(payload, {
          title: 'My Page',
          managers: [editor.id],
        })
        const other = await testData.createPage(payload, { title: 'Someone Else Page' })

        const result = await payload.find({
          collection: 'pages',
          user: managerUser(editor),
          overrideAccess: false,
        })
        const ids = result.docs.map((doc) => doc.id)
        expect(ids).toContain(mine.id)
        expect(ids).not.toContain(other.id)
      })

      it('denies a manager not listed on the page', async () => {
        const outsider = await testData.createManager(payload, { name: 'Outsider', roles: [] })
        const page = await testData.createPage(payload, { title: 'Locked Page' })

        await expect(
          payload.findByID({
            collection: 'pages',
            id: page.id,
            user: managerUser(outsider),
            overrideAccess: false,
          }),
        ).rejects.toThrow()
        await expect(
          payload.update({
            collection: 'pages',
            id: page.id,
            data: { title: 'Should Not Save' },
            user: managerUser(outsider),
            overrideAccess: false,
          }),
        ).rejects.toThrow()
      })

      it('does not grant create or delete via the managers field', async () => {
        const editor = await testData.createManager(payload, { name: 'No CRUD Editor', roles: [] })
        const page = await testData.createPage(payload, {
          title: 'No Delete Page',
          managers: [editor.id],
        })

        await expect(
          payload.create({
            collection: 'pages',
            data: createData<'pages'>({
              title: 'Editor Created',
              content: createTestLexicalContent(),
            }),
            user: managerUser(editor),
            overrideAccess: false,
          }),
        ).rejects.toThrow()
        await expect(
          payload.delete({
            collection: 'pages',
            id: page.id,
            user: managerUser(editor),
            overrideAccess: false,
          }),
        ).rejects.toThrow()
      })
    })

    describe('Services — the derived `atlas-service-manager` role (#1055)', () => {
      it('derives from an atlas service, never from an app key, and grants no service of its own', async () => {
        const created = await testData.createManager(payload, {
          name: 'Derived Service Manager',
          roles: [],
        })
        const app = await testData.createClient(payload, created.id, {
          label: 'Derived App Key',
          roles: ['wemeditate-app-client'],
        })
        expect(virtualRoles(await testData.authUser(payload, created))).toEqual([])

        const mine = await testData.createClient(payload, created.id, {
          label: 'Derived Atlas Site',
          roles: ['sahaj-atlas-client'],
        })
        const stranger = await testData.createManager(payload, { roles: [] })
        const other = await testData.createClient(payload, stranger.id, {
          label: 'Derived Other Site',
          roles: ['sahaj-atlas-client'],
        })
        const manager = await testData.authUser(payload, created)
        expect(virtualRoles(manager)).toEqual(['atlas-service-manager'])

        // Payload 404s a hidden collection's document route, so this is what
        // opens the Install tab to them.
        const hidden = payload.collections.clients.config.admin.hidden as (args: {
          user: unknown
        }) => boolean
        expect(hidden({ user: manager })).toBe(false)
        const unlisted = await testData.createManager(payload, { roles: [] })
        expect(hidden({ user: await testData.authUser(payload, unlisted) })).toBe(true)

        // The role adds no `clients` grant: the listing is what reaches a row.
        const read = await payload.find({
          collection: 'clients',
          where: { id: { in: [mine.id, other.id, app.id] } },
          user: manager,
          overrideAccess: false,
        })
        expect(read.docs.map((doc) => doc.id).sort()).toEqual([mine.id, app.id].sort())
      })
    })

    describe('Pages — the derived `page-editor` role', () => {
      // `authUser`, not the create response: the role is read off the
      // `managedPages` join, which only a re-read carries.
      it('reads the web project but updates only the pages listing them', async () => {
        const created = await testData.createManager(payload, {
          name: 'Derived Page Editor',
          roles: [],
        })
        const mine = await testData.createPage(payload, {
          title: 'Derived Mine',
          managers: [created.id],
        })
        const other = await testData.createPage(payload, { title: 'Derived Other' })
        const editor = await testData.authUser(payload, created)
        expect(virtualRoles(editor)).toEqual(['page-editor'])

        // Project membership is implicit read of every page in it.
        const read = await payload.findByID({
          collection: 'pages',
          id: other.id,
          user: editor,
          overrideAccess: false,
        })
        expect(read.id).toBe(other.id)

        const updated = await payload.update({
          collection: 'pages',
          id: mine.id,
          data: { title: 'Derived Mine Edited' },
          user: editor,
          overrideAccess: false,
        })
        expect(updated.title).toBe('Derived Mine Edited')

        await expect(
          payload.update({
            collection: 'pages',
            id: other.id,
            data: { title: 'Should Not Save' },
            user: editor,
            overrideAccess: false,
          }),
        ).rejects.toThrow()
      })

      it('cannot list itself, or anyone else, on a page', async () => {
        // The field-level lock: writing `Pages.managers` hands out the role.
        const created = await testData.createManager(payload, { name: 'Self Lister', roles: [] })
        const outsider = await testData.createManager(payload, { name: 'Hopeful', roles: [] })
        const page = await testData.createPage(payload, {
          title: 'Locked Editors',
          managers: [created.id],
        })
        const editor = await testData.authUser(payload, created)

        const saved = await payload.update({
          collection: 'pages',
          id: page.id,
          data: { managers: [created.id, outsider.id] },
          user: editor,
          overrideAccess: false,
          depth: 0,
        })
        expect(saved.managers).toEqual([created.id])
      })

      it('offers English alone, though pages are localized', async () => {
        // A deliberate choice: a page assignment names no language, so another
        // locale comes from a stored role (`filterAvailableLocales`).
        const created = await testData.createManager(payload, { name: 'Page Locales', roles: {} })
        await testData.createPage(payload, { title: 'Locale Page', managers: [created.id] })
        const editor = await testData.authUser(payload, created)
        const offered = filterAvailableLocales({
          locales: payload.config.localization ? payload.config.localization.locales : [],
          req: { user: editor } as unknown as PayloadRequest,
        })
        expect(offered.map((locale) => locale.code)).toEqual(['en'])
      })
    })

    describe('Regions — recursive inheritance via breadcrumbs', () => {
      // Non-'manual' mapboxId keeps the conditionally-required coordinate fields
      // out of validation.
      let fillerManagerId: number
      beforeAll(async () => {
        const filler = await testData.createManager(payload, {
          name: 'Filler Region Manager',
          roles: [],
        })
        fillerManagerId = filler.id
      })

      const createRegion = (data: RegionFixture) =>
        payload.create({
          collection: 'regions',
          data: createData<'regions'>({
            level: 'country',
            name: 'Region',
            mapboxId: `place.${Math.random().toString(36).slice(2)}`,
            managers: [fillerManagerId],
            ...data,
          }),
          depth: 0,
        })

      it('an ancestor manager reaches every descendant but not a sibling branch', async () => {
        // Country → Region → City → Venue (the 4-level Atlas tree).
        const country = await createRegion({ level: 'country', name: 'Atlasia' })
        const region = await createRegion({ level: 'region', name: 'North', parent: country.id })
        const city = await createRegion({ level: 'city', name: 'Capital', parent: region.id })
        const venue = await createRegion({ level: 'venue', name: 'Downtown', parent: city.id })

        // A separate branch the manager must NOT reach. (A venue nests only
        // under a city, so the branch goes country → city → venue.)
        const otherCountry = await createRegion({ level: 'country', name: 'Otherland' })
        const otherCity = await createRegion({
          level: 'city',
          name: 'Far City',
          parent: otherCountry.id,
        })
        const otherVenue = await createRegion({
          level: 'venue',
          name: 'Far Venue',
          parent: otherCity.id,
        })

        // List the manager on the country root only.
        const mgr = await testData.createManager(payload, { name: 'Country Manager', roles: [] })
        await payload.update({
          collection: 'regions',
          id: country.id,
          data: { managers: [mgr.id] },
        })

        // Reads: every node in the managed subtree resolves. The sibling does not.
        const visible = await payload.find({
          collection: 'regions',
          user: managerUser(mgr),
          overrideAccess: false,
          pagination: false,
        })
        const visibleIds = visible.docs.map((doc) => doc.id)
        expect(visibleIds).toEqual(
          expect.arrayContaining([country.id, region.id, city.id, venue.id]),
        )
        expect(visibleIds).not.toContain(otherVenue.id)
        expect(visibleIds).not.toContain(otherCountry.id)

        // Updates: inherited down the whole chain, including the deepest leaf.
        for (const node of [country, region, city, venue]) {
          const updated = await payload.update({
            collection: 'regions',
            id: node.id,
            data: { subtitle: 'managed' },
            user: managerUser(mgr),
            overrideAccess: false,
          })
          expect(updated.id).toBe(node.id)
        }

        // The sibling-branch venue is denied for both read and update.
        await expect(
          payload.findByID({
            collection: 'regions',
            id: otherVenue.id,
            user: managerUser(mgr),
            overrideAccess: false,
          }),
        ).rejects.toThrow()
        await expect(
          payload.update({
            collection: 'regions',
            id: otherVenue.id,
            data: { subtitle: 'nope' },
            user: managerUser(mgr),
            overrideAccess: false,
          }),
        ).rejects.toThrow()
      })
    })
  })

  describe('Atlas manager — region-subtree write scoping', () => {
    const managerUser = (m: ManagerFixture) => ({ ...m, collection: 'managers' as const })

    let atlasManager: Awaited<ReturnType<typeof testData.authUser>>
    let fillerId: number
    let countryId: number
    let regionId: number
    let cityId: number
    let venueId: number
    let otherCountryId: number
    let otherVenueId: number

    // Non-'manual' mapboxId keeps the conditionally-required coordinate fields
    // out of validation. Pass a `user` to exercise access
    // (overrideAccess: false). Omit it to set up fixtures as admin.
    const createRegion = (data: RegionFixture, user?: ManagerFixture) =>
      payload.create({
        collection: 'regions',
        data: createData<'regions'>({
          level: 'country',
          name: 'Region',
          mapboxId: `place.${Math.random().toString(36).slice(2)}`,
          managers: [fillerId],
          ...data,
        }),
        depth: 0,
        ...(user ? { user: managerUser(user), overrideAccess: false } : { overrideAccess: true }),
      })

    const createEvent = (data: FixtureOverrides<Event>, user?: ManagerFixture) =>
      payload.create({
        collection: 'events',
        // draft: the now-required title/schedule are validated only on publish.
        draft: true,
        data: createData<'events'>({
          eventType: 'offline',
          registrationMode: 'sahaj-atlas',
          manager: fillerId,
          ...data,
        }),
        depth: 0,
        ...(user ? { user: managerUser(user), overrideAccess: false } : { overrideAccess: true }),
      })

    beforeAll(async () => {
      const filler = await testData.createManager(payload, { name: 'Atlas Filler', roles: [] })
      fillerId = filler.id
      const listed = await testData.createManager(payload, {
        name: 'Atlas Manager',
        roles: [],
      })

      // country > region (owned) > city > venue, plus a separate branch.
      // Distinct names from the sibling describe block (slugs are unique).
      const country = await createRegion({ level: 'country', name: 'AtlasMgr Country' })
      countryId = country.id
      const region = await createRegion({
        level: 'region',
        name: 'AtlasMgr Region',
        parent: countryId,
        managers: [listed.id],
      })
      regionId = region.id
      // `atlas-region-manager` is derived from that listing, so the user has to
      // be re-read once it exists — see `testData.authUser`.
      atlasManager = await testData.authUser(payload, listed)
      const city = await createRegion({ level: 'city', name: 'AtlasMgr City', parent: regionId })
      cityId = city.id
      const venue = await createRegion({
        level: 'venue',
        name: 'AtlasMgr Venue',
        parent: cityId,
      })
      venueId = venue.id

      const otherCountry = await createRegion({ level: 'country', name: 'AtlasMgr Otherland' })
      otherCountryId = otherCountry.id
      const otherCity = await createRegion({
        level: 'city',
        name: 'AtlasMgr Far City',
        parent: otherCountryId,
      })
      const otherVenue = await createRegion({
        level: 'venue',
        name: 'AtlasMgr Far Venue',
        parent: otherCity.id,
      })
      otherVenueId = otherVenue.id
    })

    it('resolves the owned-region subtree once across one /api/access evaluation (#749)', async () => {
      // `getAccessResults` IS what `GET /api/access` calls. It fires every
      // operation of every collection — including the `readVersions` #719
      // added — in one `Promise.all` with byte-identical args, and dedups
      // nothing between them. Uncached, `resolveManagedDocIds` ran once per
      // operation that reached it.
      const req = {
        payload,
        user: managerUser(atlasManager),
        locale: 'en',
        context: {},
        headers: new Headers() as PayloadRequest['headers'],
      } as PayloadRequest

      const findSpy = vi.spyOn(payload, 'find')
      try {
        await getAccessResults({ req })

        // The roots query (`directManagerWhere` → a bare `or`) and the
        // breadcrumb-descendant query are the two `resolveManagedDocIds` makes
        // per (collection, user). Each must appear exactly once.
        const regionFinds = findSpy.mock.calls
          .map(([args]) => args)
          .filter((args) => args.collection === 'regions')
        const rootFinds = regionFinds.filter((args) => Array.isArray(args.where?.or))
        const descendantFinds = regionFinds.filter(
          (args) => 'breadcrumbs.doc' in (args.where ?? {}),
        )

        expect(rootFinds).toHaveLength(1)
        expect(descendantFinds).toHaveLength(1)
      } finally {
        findSpy.mockRestore()
      }
    })

    it('exposes the role as project-scoped: read everywhere, write only on events/regions', () => {
      const user = managerUser(atlasManager)
      // ⚠ Every check here names a locale, and must. The role is derived from
      // the region listing, and `extractRoles` resolves a derived role only
      // once the scope does — so a check with no locale denies, exactly as it
      // does for a stored per-locale role (#665).
      const may = (collection: ContentSlug, operation: 'delete' | 'read' | 'update') =>
        hasPermission({ user, collection, operation, locale: 'en' }, bypassPermissions)

      // Project-wide implicit read across the Atlas collections.
      for (const collection of ['events', 'regions', 'images'] as const) {
        expect(may(collection, 'read')).toBe(true)
      }
      // Role grants events and regions CUD (scoped at the access layer), and
      // nothing on unrelated collections.
      expect(may('events', 'delete')).toBe(true)
      expect(may('regions', 'update')).toBe(true)
      expect(may('regions', 'delete')).toBe(true)
      expect(may('meditations', 'update')).toBe(false)
    })

    it('reads regions and events project-wide, not just within its subtree', async () => {
      const region = await payload.findByID({
        collection: 'regions',
        id: otherCountryId,
        user: managerUser(atlasManager),
        overrideAccess: false,
      })
      expect(region.id).toBe(otherCountryId)

      const event = await createEvent({ region: otherVenueId, address: { street: 'Far' } })
      const seen = await payload.findByID({
        collection: 'events',
        id: event.id,
        user: managerUser(atlasManager),
        overrideAccess: false,
      })
      expect(seen.id).toBe(event.id)
    })

    // `null` is Payload's "no extra constraint", so the admin's unfiltered list
    // and a scoped manager's are different return values, not a wider set.
    const listedIds = async (collection: 'events' | 'regions', user: PayloadRequest['user']) => {
      const req = { payload, user, context: {} } as PayloadRequest
      const where = await payload.collections[collection].config.admin.baseFilter!({
        limit: 10,
        page: 1,
        req,
        sort: '',
      })
      if (where === null) return null
      const { docs } = await payload.find({
        collection,
        where,
        depth: 0,
        draft: true,
        pagination: false,
        overrideAccess: true,
        select: {},
      })
      return new Set(docs.map((doc) => doc.id))
    }

    it('lists only what it may edit in the admin list view, and an admin everything', async () => {
      const inside = await createEvent({ region: cityId, address: { street: 'Inside' } })
      const outside = await createEvent({ region: otherVenueId, address: { street: 'Outside' } })
      const assigned = await createEvent({
        region: otherVenueId,
        manager: atlasManager.id,
        address: { street: 'Assigned' },
      })

      const events = await listedIds('events', managerUser(atlasManager))
      expect(events).toContain(inside.id)
      expect(events).toContain(assigned.id)
      expect(events).not.toContain(outside.id)

      const regions = await listedIds('regions', managerUser(atlasManager))
      expect(regions).toEqual(new Set([regionId, cityId, venueId]))

      expect(await listedIds('events', managerUser(env.adminUser))).toBeNull()
    })

    it('fails closed on regions for an assignee who owns none', async () => {
      const named = await testData.createManager(payload, {
        name: 'Atlas Listed Assignee',
        roles: [],
      })
      const own = await createEvent({
        region: otherVenueId,
        manager: named.id,
        address: { street: 'Assignee Own' },
      })
      const assignee = await testData.authUser(payload, named)

      expect(await listedIds('events', managerUser(assignee))).toEqual(new Set([own.id]))
      // The one branch where a wrong polarity would be a hole: no owned
      // subtree makes the list-level `update` scope `false`, which has to
      // become a match-nothing Where and not an unfiltered list.
      expect(await listedIds('regions', managerUser(assignee))).toEqual(new Set())
    })

    it('updates regions within its subtree, but not a sibling branch or an ancestor', async () => {
      const updated = await payload.update({
        collection: 'regions',
        id: cityId,
        data: { subtitle: 'mine' },
        user: managerUser(atlasManager),
        overrideAccess: false,
      })
      expect(updated.id).toBe(cityId)

      for (const id of [otherVenueId, countryId]) {
        await expect(
          payload.update({
            collection: 'regions',
            id,
            data: { subtitle: 'nope' },
            user: managerUser(atlasManager),
            overrideAccess: false,
          }),
        ).rejects.toThrow()
      }
    })

    it('creates a sub-region only beneath a region it owns', async () => {
      const created = await createRegion(
        { level: 'city', name: 'AtlasMgr New City', parent: regionId },
        atlasManager,
      )
      expect(created.id).toBeDefined()

      await expect(
        createRegion(
          { level: 'city', name: 'AtlasMgr Nope', parent: otherCountryId },
          atlasManager,
        ),
      ).rejects.toThrow()
    })

    // A country takes no parent, so `requireParent` owes this one an authority
    // message rather than the field error it gives every other level.
    it('cannot create a root region (no parent) — only children of owned regions', async () => {
      await expect(
        createRegion({ level: 'country', name: 'AtlasMgr Rogue Country' }, atlasManager),
      ).rejects.toThrow(/inside your own area/)
    })

    it('lets admins create root regions despite the create hook', async () => {
      const admin = await testData.createManager(payload, {
        name: 'AtlasMgr Admin',
        type: 'admin' as const,
      })
      const created = await createRegion(
        { level: 'country', name: 'AtlasMgr Admin Country' },
        admin,
      )
      expect(created.id).toBeDefined()
    })

    it('deletes a sub-region beneath a region it owns, with the regions beneath that', async () => {
      // No `managers`, which the fixture otherwise fills: a listing is itself a
      // grant, so `refuseDeleteWhileInUse` holds the delete until it is cleared.
      const city = await createRegion({
        level: 'city',
        managers: [],
        name: 'AtlasMgr Doomed',
        parent: regionId,
      })
      const venue = await createRegion({
        level: 'venue',
        managers: [],
        name: 'AtlasMgr Doomed Hall',
        parent: city.id,
      })

      await payload.delete({
        collection: 'regions',
        id: city.id,
        user: managerUser(atlasManager),
        overrideAccess: false,
      })

      const { totalDocs } = await payload.count({
        collection: 'regions',
        where: { id: { in: [city.id, venue.id] } },
      })
      expect(totalDocs).toBe(0)
    })

    it('cannot delete the region it is listed on, or one outside its subtree', async () => {
      // 403 is access's answer. The subtree hook, which runs after it, answers 409.
      for (const id of [regionId, otherVenueId]) {
        await expect(
          payload.delete({
            collection: 'regions',
            id,
            user: managerUser(atlasManager),
            overrideAccess: false,
          }),
        ).rejects.toMatchObject({ status: 403 })
      }
    })

    it('creates events only within its subtree', async () => {
      const created = await createEvent(
        { region: venueId, address: { street: 'Inside' } },
        atlasManager,
      )
      expect(created.id).toBeDefined()

      await expect(
        createEvent({ region: otherVenueId, address: { street: 'Outside' } }, atlasManager),
      ).rejects.toThrow()
    })

    it('updates and trashes events within its subtree, but not outside', async () => {
      const inside = await createEvent({ region: cityId, address: { street: 'In' } })
      const outside = await createEvent({ region: otherVenueId, address: { street: 'Out' } })

      const updated = await payload.update({
        collection: 'events',
        id: inside.id,
        draft: true,
        data: { address: { street: 'In edited' } },
        user: managerUser(atlasManager),
        overrideAccess: false,
      })
      expect(updated.id).toBe(inside.id)

      await expect(
        payload.update({
          collection: 'events',
          id: outside.id,
          draft: true,
          data: { address: { street: 'no' } },
          user: managerUser(atlasManager),
          overrideAccess: false,
        }),
      ).rejects.toThrow()

      // The `delete` op (permanent delete / the trash button's hard path) is
      // scoped the same way: allowed inside, denied outside. Soft-delete via an
      // `update` to `deletedAt` is covered by the update assertions above.
      const trashed = await payload.delete({
        collection: 'events',
        id: inside.id,
        user: managerUser(atlasManager),
        overrideAccess: false,
      })
      expect(trashed.id).toBe(inside.id)

      await expect(
        payload.delete({
          collection: 'events',
          id: outside.id,
          user: managerUser(atlasManager),
          overrideAccess: false,
        }),
      ).rejects.toThrow()
    })

    it('keeps write access to an event it directly manages, even outside its subtree', async () => {
      const owned = await createEvent({
        region: otherVenueId,
        manager: atlasManager.id,
        address: { street: 'Owned' },
      })
      const updated = await payload.update({
        collection: 'events',
        id: owned.id,
        draft: true,
        data: { address: { street: 'Owner edit' } },
        user: managerUser(atlasManager),
        overrideAccess: false,
      })
      expect(updated.id).toBe(owned.id)
    })

    it('rejects re-homing an in-subtree event to a region outside the subtree', async () => {
      const inside = await createEvent({ region: cityId, address: { street: 'Stay put' } })
      await expect(
        payload.update({
          collection: 'events',
          id: inside.id,
          draft: true,
          data: { region: otherVenueId },
          user: managerUser(atlasManager),
          overrideAccess: false,
        }),
      ).rejects.toThrow()
    })

    it('rejects re-parenting an owned region under one it does not own', async () => {
      await expect(
        payload.update({
          collection: 'regions',
          id: cityId,
          data: { parent: otherCountryId },
          user: managerUser(atlasManager),
          overrideAccess: false,
        }),
      ).rejects.toThrow()
    })

    // Clearing `parent` makes the region a root, outside every subtree above
    // it — including the one region the manager is listed on. Payload reads
    // `'none'` as empty only after access has run.
    it('rejects clearing the parent of a region in its subtree, its own top region included', async () => {
      for (const parent of [null, 'none']) {
        for (const id of [cityId, regionId]) {
          await expect(
            payload.update({
              collection: 'regions',
              id,
              data: { parent: parent as null },
              user: managerUser(atlasManager),
              overrideAccess: false,
            }),
          ).rejects.toThrow(/not allowed/)
        }
        await expect(
          payload.update({
            collection: 'regions',
            where: { id: { equals: cityId } },
            data: { parent: parent as null },
            user: managerUser(atlasManager),
            overrideAccess: false,
          }),
        ).rejects.toThrow(/not allowed/)
      }
      const city = await payload.findByID({ collection: 'regions', id: cityId, depth: 0 })
      expect(relationId(city.parent)).toBe(regionId)
    })

    // The admin form posts `parent: null` for a country, where the field is
    // hidden: a parent that was already empty is not a move.
    it('still saves a root region it is listed on', async () => {
      const listed = await testData.createManager(payload, { name: 'Country Manager', roles: [] })
      const country = await createRegion({
        level: 'country',
        name: 'AtlasMgr Rootland',
        managers: [listed.id],
      })
      const countryManager = await testData.authUser(payload, listed)
      const saved = await payload.update({
        collection: 'regions',
        id: country.id,
        data: { parent: null, name: 'AtlasMgr Rootland Renamed' },
        user: managerUser(countryManager),
        overrideAccess: false,
      })
      expect(saved.name).toBe('AtlasMgr Rootland Renamed')
    })

    // A region is what a region manager's write access to an event reads, and
    // Payload skips `required` on a draft.
    it('refuses an event with no region, on a draft and for an admin too', async () => {
      for (const user of [atlasManager, undefined]) {
        await expect(createEvent({ address: { street: 'Nowhere' } }, user)).rejects.toThrow(
          /invalid: region/,
        )
      }
      // Payload reads both as empty before the hook runs.
      for (const region of ['', 'none']) {
        await expect(
          createEvent({ region: region as unknown as number, address: { street: 'Blank' } }),
        ).rejects.toThrow(/invalid: region/)
      }

      const inside = await createEvent({ region: cityId, address: { street: 'Keep' } })
      await expect(
        payload.update({
          collection: 'events',
          id: inside.id,
          draft: true,
          // What a cleared picker posts; the generated type calls it required.
          data: { region: null as unknown as number },
          user: managerUser(atlasManager),
          overrideAccess: false,
        }),
      ).rejects.toThrow(/invalid: region/)
    })

    it('accepts a region posted as a numeric string', async () => {
      const created = await createEvent(
        { region: String(cityId) as unknown as number, address: { street: 'String id' } },
        atlasManager,
      )
      expect(relationId(created.region)).toBe(cityId)
    })

    // A parentless non-country region sits outside every subtree above it, so
    // only an admin could ever reach it or its events (`requireParent`).
    it('refuses a region, city or venue created with no parent, for an admin too', async () => {
      for (const user of [atlasManager, undefined]) {
        for (const level of ['region', 'city', 'venue'] as const) {
          await expect(createRegion({ level, name: `Rootless ${level}` }, user)).rejects.toThrow(
            /invalid: parent/,
          )
        }
      }
      // Non-vacuous: a country is still created with no parent, as the root is.
      const root = await createRegion({ level: 'country', name: 'Rootful Country' })
      expect(relationId(root.parent)).toBeNull()
    })

    // #1313 refuses a region manager's clear at the access layer; this is the
    // same refusal for an admin, who passes that layer.
    it('refuses clearing a non-country region’s parent for an admin', async () => {
      // Payload reads all three as empty, but only after access has run.
      for (const parent of [null, '', 'none']) {
        await expect(
          payload.update({
            collection: 'regions',
            id: cityId,
            data: { parent: parent as null },
            overrideAccess: true,
          }),
        ).rejects.toThrow(/invalid: parent/)
      }
      const city = await payload.findByID({ collection: 'regions', id: cityId, depth: 0 })
      expect(relationId(city.parent)).toBe(regionId)
    })

    // Bookkeeping and job writes name no parent, and must still land on a row
    // stored before `requireParent` — production held one (city 1728, Kazan).
    it('lets a write that leaves parent out save an older parentless region', async () => {
      const legacy = await createRegion({ level: 'city', name: 'Legacy City', parent: regionId })
      await payload.db.updateOne({ collection: 'regions', id: legacy.id, data: { parent: null } })
      const saved = await payload.update({
        collection: 'regions',
        id: legacy.id,
        data: { name: 'Legacy City edited' },
        overrideAccess: true,
      })
      expect(saved.name).toBe('Legacy City edited')
      expect(relationId(saved.parent)).toBeNull()
    })

    // The carve-out above is for a write that leaves the row's meaning alone. A
    // level change leaves `parent` out too, and would store the very row the
    // guard exists to refuse.
    it('refuses promoting a parentless country to a level that needs a parent', async () => {
      const root = await createRegion({ level: 'country', name: 'Promotable Country' })
      await expect(
        payload.update({
          collection: 'regions',
          id: root.id,
          data: { level: 'city' },
          overrideAccess: true,
        }),
      ).rejects.toThrow(/invalid: parent/)
      // Naming a parent in the same write is how the promotion is meant to go.
      const promoted = await payload.update({
        collection: 'regions',
        id: root.id,
        data: { level: 'city', parent: countryId },
        overrideAccess: true,
      })
      expect(promoted.level).toBe('city')
      expect(relationId(promoted.parent)).toBe(countryId)
    })

    // Bookkeeping and job writes name no region, and must still land on a row
    // stored before `requireRegion`.
    it('lets a write that leaves region out save an older regionless event', async () => {
      const legacy = await createEvent({ region: cityId, address: { street: 'Legacy' } })
      await storeInvalidEvent(payload, legacy.id, { region: null })
      const saved = await payload.update({
        collection: 'events',
        id: legacy.id,
        draft: true,
        data: { address: { street: 'Legacy edited' } },
      })
      expect(saved.region ?? null).toBeNull()
    })

    // Restore runs update access with `{ _status }` alone, then writes the old
    // version's region (`keepRegionInSubtree`).
    it('refuses restoring a version that would move an event out of its subtree', async () => {
      const event = await testData.createEvent(payload, {
        region: otherVenueId,
        manager: fillerId,
        _status: 'published',
      })
      await payload.update({ collection: 'events', id: event.id, data: { region: cityId } })
      const { docs } = await payload.findVersions({
        collection: 'events',
        where: { parent: { equals: event.id } },
        sort: 'createdAt',
        depth: 0,
      })
      const outsideVersion = docs.find((v) => relationId(v.version.region) === otherVenueId)
      expect(outsideVersion).toBeDefined()

      await expect(
        payload.restoreVersion({
          collection: 'events',
          id: outsideVersion!.id,
          user: managerUser(atlasManager),
          overrideAccess: false,
        }),
      ).rejects.toThrow(/inside your own area/)
      const stored = await payload.findByID({ collection: 'events', id: event.id, depth: 0 })
      expect(relationId(stored.region)).toBe(cityId)
    })

    it('refuses a create that skips access but names a region outside its subtree', async () => {
      await expect(
        payload.create({
          collection: 'events',
          draft: true,
          data: createData<'events'>({
            eventType: 'offline',
            registrationMode: 'sahaj-atlas',
            region: otherVenueId,
            address: { street: 'Skipped access' },
          }),
          user: managerUser(atlasManager),
          overrideAccess: true,
        }),
      ).rejects.toThrow(/inside your own area/)
    })

    // Duplicate runs create access with empty data, so it cannot see the copied
    // region or parent. Every collection this scoping covers owes the flag.
    it('offers no duplicate on a region-scoped collection', async () => {
      const scoped = payload.config.collections.filter((c) =>
        isRegionSubtreeCollection(c.slug as ContentSlug),
      )
      expect(scoped.map((c) => c.slug).sort()).toEqual(['events', 'regions'])
      for (const { slug } of scoped) {
        expect(payload.collections[slug].config.disableDuplicate).toBe(true)
        // Refused before the id is read.
        await expect(payload.duplicate({ collection: slug, id: 1 })).rejects.toThrow(
          /cannot be duplicated/,
        )
      }
      // Payload gives an auth collection this flag only when the key is absent,
      // and it sanitizes after every plugin — so a plugin writing `false` here
      // would register both duplicate routes.
      for (const slug of ['managers', 'clients'] as const) {
        expect(payload.collections[slug].config.disableDuplicate).toBe(true)
      }
    })

    it('cannot create an event when it is listed nowhere', async () => {
      // A manager listed on no region and named on no event holds neither
      // Atlas role, so nothing grants `events: create` at all.
      const unlisted = await testData.createManager(payload, {
        name: 'Unlisted Atlas Manager',
        roles: [],
      })
      await expect(
        createEvent({ region: cityId, address: { street: 'Nope' } }, unlisted),
      ).rejects.toThrow()
    })

    it('grants an event assignee update and delete on that event, and no create', async () => {
      const named = await testData.createManager(payload, { name: 'Event Assignee', roles: [] })
      const own = await createEvent({ region: otherVenueId, manager: named.id })
      const assignee = await testData.authUser(payload, named)

      expect(
        hasPermission(
          { user: assignee, collection: 'events', operation: 'update', locale: 'en' },
          bypassPermissions,
        ),
      ).toBe(true)
      expect(
        hasPermission(
          { user: assignee, collection: 'events', operation: 'create', locale: 'en' },
          bypassPermissions,
        ),
      ).toBe(false)

      // The grant narrows to the events naming them: their own, and no other
      // in the same region. `allowContact` rides along because a phone sent
      // without the box is refused (`hooks/withholdContact.ts`), which would
      // read as a refused grant.
      const nobodys = await createEvent({ region: otherVenueId })
      await expect(
        payload.update({
          collection: 'events',
          id: own.id,
          data: { allowContact: true, contactPhone: '+44 20 1111 2222' },
          user: assignee,
          overrideAccess: false,
          draft: true,
        }),
      ).resolves.toMatchObject({ contactPhone: '+44 20 1111 2222' })
      await expect(
        payload.update({
          collection: 'events',
          id: nobodys.id,
          data: { allowContact: true, contactPhone: '+44 20 3333 4444' },
          user: assignee,
          overrideAccess: false,
          draft: true,
        }),
      ).rejects.toThrow()
    })
  })

  describe('Atlas roles derived from a listing (#1068)', () => {
    /** Read the manager back the way an authenticated request carries them. */
    const reload = (manager: { id: number }) => testData.authUser(payload, manager)

    const grants = (user: unknown, collection: 'events' | 'managers' | 'regions') =>
      hasPermission(
        { user: user as never, collection, operation: 'update', locale: 'en' },
        bypassPermissions,
      )

    let country: number
    let city: number
    let farCity: number

    beforeAll(async () => {
      const region = (data: RegionFixture) =>
        payload.create({
          collection: 'regions',
          data: createData<'regions'>({
            level: 'country',
            name: 'Derived Region',
            mapboxId: `place.${Math.random().toString(36).slice(2)}`,
            ...data,
          }),
          depth: 0,
          overrideAccess: true,
        })
      country = (await region({ level: 'country', name: 'Derivia' })).id
      city = (await region({ level: 'city', name: 'Derivia City', parent: country })).id
      // Outside Derivia's subtree, and under a country of its own: only a
      // country may be parentless (`requireParent`).
      const farCountry = (await region({ level: 'country', name: 'Far Derivia' })).id
      farCity = (await region({ level: 'city', name: 'Far Derivia City', parent: farCountry })).id
    })

    it('holds the region role in every locale with nothing stored, and drops it when unlisted', async () => {
      const manager = await testData.createManager(payload, { name: 'Listed', roles: {} })
      expect(grants(await reload(manager), 'regions')).toBe(false)

      await payload.update({
        collection: 'regions',
        id: country,
        data: { managers: [manager.id] },
        overrideAccess: true,
      })
      const listed = await reload(manager)
      // Nothing was written to `roles`: the listing is the whole record of it.
      expect(listed.roles ?? []).toEqual([])
      for (const locale of ['en', 'fr', 'cs'] as const) {
        expect(
          hasPermission(
            { user: listed as never, collection: 'regions', operation: 'update', locale },
            bypassPermissions,
          ),
          `the derived role should apply in ${locale}`,
        ).toBe(true)
      }

      await payload.update({
        collection: 'regions',
        id: country,
        data: { managers: [] },
        overrideAccess: true,
      })
      expect(grants(await reload(manager), 'regions')).toBe(false)
    })

    it('holds the event role for an assignment, and drops it when reassigned', async () => {
      const manager = await testData.createManager(payload, { name: 'Assigned', roles: {} })
      // Published, so the un-assignment below is an ordinary save: a
      // `draft: true` update leaves the main table's `manager` alone, and the
      // join this role is derived from reads that column.
      const event = await testData.createEvent(payload, {
        title: 'Assigned Program',
        region: farCity,
        manager: manager.id,
        _status: 'published',
      })

      const assignee = await reload(manager)
      expect(assignee.roles ?? []).toEqual([])
      expect(grants(assignee, 'events')).toBe(true)
      // The event role picks on nothing, so it reaches no roster.
      expect(grants(assignee, 'managers')).toBe(false)
      expect(grants(assignee, 'regions')).toBe(false)

      // ⚠ **Two writes.** A managed stage requires a manager, so the stage has
      // to come down first — and no writer moves `verified` back to
      // `unverified`, which is why the lifecycle guard refuses it (#1121). The
      // un-assignment itself is the ordinary save under test.
      await setLifecycleState({
        payload,
        collection: 'events',
        id: event.id,
        data: { verificationStage: 'unverified' },
      })
      await payload.update({
        collection: 'events',
        id: event.id,
        data: { manager: null },
        overrideAccess: true,
        context: { skipVerifyHook: true },
      })
      expect(grants(await reload(manager), 'events')).toBe(false)
    })

    it('lets an event assignee save the event their role comes from', async () => {
      // ⚠ Payload's admin posts the WHOLE document, `region` included. An
      // assignee owns no region, so a re-home test with no exemption for an
      // unchanged value refused every save of their own event — and a save is
      // what re-verifies it.
      const named = await testData.createManager(payload, { name: 'Saver', roles: {} })
      const event = await testData.createEvent(payload, {
        title: 'Assignee saves this',
        region: farCity,
        manager: named.id,
        _status: 'published',
      })
      const assignee = await testData.authUser(payload, named)

      const saved = await payload.update({
        collection: 'events',
        id: event.id,
        data: { region: farCity, contactPhone: '+44 20 7777 8888' },
        user: assignee,
        overrideAccess: false,
      })
      expect(saved.contactPhone).toBe('+44 20 7777 8888')

      // A real re-home is still refused.
      await expect(
        payload.update({
          collection: 'events',
          id: event.id,
          data: { region: city },
          user: assignee,
          overrideAccess: false,
        }),
      ).rejects.toThrow()
    })

    it('lets a region manager save the region they are listed on', async () => {
      // Their own top region's parent sits ABOVE the subtree, so the same
      // unchanged-value refusal blocked every save of it.
      const parent = await payload.create({
        collection: 'regions',
        data: createData<'regions'>({
          level: 'country',
          name: 'Above Derivia',
          mapboxId: 'place.above-derivia',
        }),
        depth: 0,
        overrideAccess: true,
      })
      const listed = await testData.createManager(payload, { name: 'Root Saver', roles: {} })
      const root = await payload.create({
        collection: 'regions',
        data: createData<'regions'>({
          level: 'region',
          name: 'Derivia State',
          mapboxId: 'place.derivia-state',
          parent: parent.id,
          managers: [listed.id],
        }),
        depth: 0,
        overrideAccess: true,
      })
      const manager = await testData.authUser(payload, listed)

      const saved = await payload.update({
        collection: 'regions',
        id: root.id,
        data: { parent: parent.id, subtitle: 'saved by its own manager' },
        user: manager,
        overrideAccess: false,
      })
      expect(saved.subtitle).toBe('saved by its own manager')

      // A real re-parent out of the subtree is still refused.
      await expect(
        payload.update({
          collection: 'regions',
          id: root.id,
          data: { parent: country },
          user: manager,
          overrideAccess: false,
        }),
      ).rejects.toThrow()
    })

    it('offers English alone to a manager whose only role is derived', async () => {
      // The role is held in every locale, and still opens no locale here: the
      // only localized fields either Atlas role grants are the address names a
      // job writes, so a second language would author nothing. Asserted
      // against the booted config rather than trusted, since the day one of
      // those collections takes a localized field a manager AUTHORS, this
      // answer is wrong.
      const listed = await testData.createManager(payload, { name: 'Locales', roles: {} })
      await payload.update({
        collection: 'regions',
        id: country,
        data: { managers: [listed.id] },
        overrideAccess: true,
      })
      const manager = await testData.authUser(payload, listed)
      const locales = payload.config.localization
        ? payload.config.localization.locales
        : /* v8 ignore next */ []

      const offered = filterAvailableLocales({
        locales,
        req: { user: manager } as unknown as PayloadRequest,
      })
      expect(offered.map((locale) => locale.code)).toEqual(['en'])

      // ⚠ A group's own fields are not in the collection's `flattenedFields`.
      // Stopping there reported an empty set however many localized subfields
      // `address` gained, so this descends.
      const localizedPaths = (fields: readonly unknown[], prefix = ''): string[] =>
        fields.flatMap((entry) => {
          const field = entry as { name?: string; localized?: boolean; flattenedFields?: unknown[] }
          const path = field.name ? `${prefix}${field.name}` : prefix
          return [
            ...(field.localized ? [path] : []),
            ...localizedPaths(field.flattenedFields ?? [], field.name ? `${path}.` : prefix),
          ]
        })

      expect(localizedPaths(payload.collections.regions!.config.flattenedFields)).toEqual([])
      // An allowlist, so a third entry is the bug: these two are
      // `localizeEventAddress`'s to write, and a street a manager types over is
      // copied into every locale, so an admin locale of their own would only
      // overwrite the job's naming.
      expect(localizedPaths(payload.collections.events!.config.flattenedFields)).toEqual([
        'address.street',
        'address.city',
      ])
    })

    it('routes a proposal only by indexed relationship columns', () => {
      // ⚠ Every path in the subtree clause must be a real relationship column.
      // These facts lived in a JSON column until #1068, where
      // each path cost one inlined `jsonb_path_exists` per owned region id and
      // a country manager's read degraded to a seq scan. A JSON path added back
      // here would reintroduce that silently — the query still answers
      // correctly, only slowly — so the shape is asserted rather than trusted.
      const fieldsOf = (slug: 'user-submissions' | 'events') =>
        payload.collections[slug]!.config.flattenedFields

      expect(PROPOSAL_REGION_PATHS.length).toBeGreaterThan(0)
      for (const path of PROPOSAL_REGION_PATHS) {
        // A dotted path crosses one relationship, so resolve the hop first.
        const [head, tail] = path.split('.')
        const onSubmission = fieldsOf('user-submissions').find(
          (field) => 'name' in field && field.name === head,
        )
        expect(onSubmission, `${path} names no field on user-submissions`).toBeDefined()
        expect(onSubmission!.type, `${path} does not start at a relationship`).toBe('relationship')

        const resolved = tail
          ? fieldsOf('events').find((field) => 'name' in field && field.name === tail)
          : onSubmission
        expect(resolved, `${path} names no field on the related collection`).toBeDefined()
        expect(resolved!.type, `${path} is not a relationship column`).toBe('relationship')
      }
    })

    it('reaches the routing region a proposal with no city is reviewed by', () => {
      // The clause and `submissionRoutingRegionId` are two spellings of one
      // rule, in two files, which no type checks against the other. The chain's
      // answer for the case that has no `region` at all — a proposal above a
      // city the atlas does not hold — has to be a column the clause queries,
      // or its region manager cannot read the row `deliverProposal` mailed them.
      expect(submissionRoutingRegionId({ region: null, routingRegion: 7 })).toBe(7)
      expect(PROPOSAL_REGION_PATHS as readonly string[]).toContain('routingRegion')

      // And a reviewer's correction still wins, so moving a proposal moves who
      // reviews it rather than leaving intake's match in charge.
      expect(submissionRoutingRegionId({ region: 4, routingRegion: 7 })).toBe(4)
    })

    describe('the delegation lock', () => {
      let regionManager: Awaited<ReturnType<typeof testData.authUser>>
      let inSubtree: number
      let outside: number
      let eventInSubtree: number

      beforeAll(async () => {
        const listed = await testData.createManager(payload, { name: 'Delegator', roles: {} })
        inSubtree = (
          await payload.create({
            collection: 'regions',
            data: createData<'regions'>({
              level: 'country',
              name: 'Delegia',
              mapboxId: 'place.delegia',
              managers: [listed.id],
            }),
            depth: 0,
            overrideAccess: true,
          })
        ).id
        outside = (
          await payload.create({
            collection: 'regions',
            data: createData<'regions'>({
              level: 'country',
              name: 'Outside Delegia',
              mapboxId: 'place.outside-delegia',
            }),
            depth: 0,
            overrideAccess: true,
          })
        ).id
        const inSubtreeCity = (
          await payload.create({
            collection: 'regions',
            data: createData<'regions'>({
              level: 'city',
              name: 'Delegia City',
              mapboxId: 'place.delegia-city',
              parent: inSubtree,
            }),
            depth: 0,
            overrideAccess: true,
          })
        ).id
        regionManager = await testData.authUser(payload, listed)
        eventInSubtree = (
          await payload.create({
            collection: 'events',
            draft: true,
            data: createData<'events'>({ eventType: 'offline', region: inSubtreeCity }),
            depth: 0,
            overrideAccess: true,
          })
        ).id
      })

      it('lets a region manager list a manager inside their subtree, on a region and an event', async () => {
        const guest = await testData.createManager(payload, { name: 'Guest', roles: {} })

        const region = await payload.update({
          collection: 'regions',
          id: inSubtree,
          data: { managers: [Number(regionManager.id), guest.id] },
          user: regionManager,
          overrideAccess: false,
        })
        expect((region.managers ?? []).map((m) => (typeof m === 'object' ? m.id : m))).toContain(
          guest.id,
        )

        const event = await payload.update({
          collection: 'events',
          id: eventInSubtree,
          data: { manager: guest.id },
          user: regionManager,
          overrideAccess: false,
          draft: true,
        })
        expect(relationId(event.manager)).toBe(guest.id)
      })

      it('strips the field on a region outside their subtree', async () => {
        const guest = await testData.createManager(payload, { name: 'Guest Outside', roles: {} })
        // The row itself is beyond their write scope, so the whole update is
        // refused rather than the field stripped — the lock's job starts where
        // the row-level scope ends.
        await expect(
          payload.update({
            collection: 'regions',
            id: outside,
            data: { managers: [guest.id] },
            user: regionManager,
            overrideAccess: false,
          }),
        ).rejects.toThrow()
      })

      it('refuses an event assignee the manager field their own grant comes from', async () => {
        const named = await testData.createManager(payload, { name: 'Self-dealer', roles: {} })
        const event = await payload.create({
          collection: 'events',
          draft: true,
          data: createData<'events'>({
            eventType: 'offline',
            region: city,
            manager: named.id,
          }),
          depth: 0,
          overrideAccess: true,
        })
        const assignee = await testData.authUser(payload, named)
        const stranger = await testData.createManager(payload, { name: 'Stranger', roles: {} })

        // Payload STRIPS a field its `access.update` refuses rather than
        // erroring, so the proof is that the save went through and `manager`
        // did not move. Reassigning and disowning are both refused. The phone
        // needs `allowContact` beside it, or the save is refused for it
        // (`hooks/withholdContact.ts`) and proves nothing.
        const reassigned = await payload.update({
          collection: 'events',
          id: event.id,
          data: { allowContact: true, manager: stranger.id, contactPhone: '+44 20 5555 6666' },
          user: assignee,
          overrideAccess: false,
          draft: true,
        })
        expect(reassigned.contactPhone).toBe('+44 20 5555 6666')
        expect(relationId(reassigned.manager)).toBe(named.id)

        const disowned = await payload.update({
          collection: 'events',
          id: event.id,
          data: { manager: null },
          user: assignee,
          overrideAccess: false,
          draft: true,
        })
        expect(relationId(disowned.manager)).toBe(named.id)
      })
    })
  })

  describe('Localized Manager Roles', () => {
    it('grants implicit read based on roles in current locale', () => {
      // Permissions are computed from roles, not explicitly set
      const managerUser = testData.dummyUser('managers', {
        id: 10,
        roles: { en: ['web-translator'] }, // Has roles in current locale
      })

      // Should have implicit read access to narrators
      expect(
        hasPermission(
          { user: managerUser, locale: 'en', collection: 'narrators', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(true)
    })

    it('denies implicit read when no roles in current locale', () => {
      // Empty roles = no permissions computed
      const managerUser = testData.dummyUser('managers', {
        id: 11,
        roles: { en: [] }, // No roles in current locale
      })

      // Should NOT have implicit read access
      expect(
        hasPermission(
          { user: managerUser, locale: 'en', collection: 'narrators', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    /**
     * The mock-only gap that hid #665 for as long as it existed.
     *
     * Every assertion above builds its user by hand, in the per-locale shape the
     * access plugin expects — so they were all green while the shape a REAL
     * authenticated request carried was a flat, default-locale array. These two
     * authenticate for actual, through `payload.auth`, which runs the strategy
     * chain the same way an HTTP request does.
     */
    describe('roles on a genuinely authenticated request', () => {
      it('carries roles for every locale, not just the default one', async () => {
        const manager = await testData.createManager(payload, {
          type: 'manager',
          // `Managers` configures `auth.verify`, so the JWT strategy's
          // `_verified` gate yields no user until this is set explicitly —
          // `create` does not imply it the way `first-register` does.
          _verified: true,
          roles: { fr: ['web-translator'], cs: ['meditations-editor', 'path-editor'] },
        })

        const token = await createSession(payload, 'managers', manager.id)

        const headers = new Headers()
        headers.set('Authorization', `JWT ${token}`)
        const { user } = await payload.auth({ headers })

        // A per-locale record, not a flat array. Before the fix this was
        // `[]` — the manager holds nothing in English — which is exactly why
        // they saw "No Projects Available" and an English-only dropdown.
        expect(Array.isArray(user?.roles)).toBe(false)
        expect(user?.roles).toEqual({
          fr: ['web-translator'],
          cs: ['meditations-editor', 'path-editor'],
        })
      })

      it('grants that manager access in their own locale and not in others', async () => {
        const manager = await testData.createManager(payload, {
          type: 'manager',
          _verified: true,
          roles: { fr: ['web-translator'] },
        })

        const token = await createSession(payload, 'managers', manager.id)

        const headers = new Headers()
        headers.set('Authorization', `JWT ${token}`)
        const { user } = await payload.auth({ headers })

        const canTranslate = (locale: 'de' | 'fr') =>
          hasPermission(
            {
              user,
              locale,
              collection: 'pages',
              operation: 'update',
              field: { localized: true },
            },
            bypassPermissions,
          )

        expect(canTranslate('fr')).toBe(true)
        // The over-grant half: this was true in all 19 locales.
        expect(canTranslate('de')).toBe(false)
      })
    })
  })

  describe('Implicit Read Access', () => {
    it('grants read to project collections for managers with roles', () => {
      // Permissions are computed from roles, not explicitly set
      // Translator role is in wemeditate-web project
      const managerUser = testData.dummyUser('managers', {
        id: 12,
        roles: { en: ['web-translator'] },
      })

      // Should have implicit read to collections in wemeditate-web project
      // Note: video-tags removed - now inline enum strings on Videos collection
      const webProjectCollections = [
        'pages',
        'meditations',
        'frames',
        'narrators',
        'songs',
        'authors',
        'albums',
        'videos',
        'forms',
      ] as const

      webProjectCollections.forEach((collection) => {
        expect(
          hasPermission(
            { user: managerUser, locale: 'en', collection, operation: 'read' },
            bypassPermissions,
          ),
        ).toBe(true)
      })

      // Should NOT have implicit read to collections only in other projects
      // lessons and app-cards are only in wemeditate-app. Lectures is shared
      // across wemeditate-web and wemeditate-app, so it IS readable here.
      expect(
        hasPermission(
          { user: managerUser, locale: 'en', collection: 'lessons', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(false)
      expect(
        hasPermission(
          { user: managerUser, locale: 'en', collection: 'app-cards', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    it('does not grant implicit read to API clients', () => {
      // Permissions are computed from roles, not explicitly set
      const clientUser = testData.dummyUser('clients', {
        id: 14,
        roles: ['wemeditate-web-client'],
      })

      // Should NOT have access to collections not in wemeditate-web project (lessons is in wemeditate-app)
      expect(
        hasPermission(
          { user: clientUser, collection: 'lessons', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    it('grants both web and atlas clients read on forms', () => {
      // `forms` is in two projects (#813): We Meditate Web renders its own
      // forms, and the atlas widget renders the report-issue form named on
      // `sy-atlas-config`. The atlas half is the grant this pins — the
      // form-builder plugin's `read: () => true` reaches the same rows without
      // it, so nothing else would notice the collection leaving the list.
      for (const role of ['wemeditate-web-client', 'sahaj-atlas-client'] as const) {
        expect(
          hasPermission(
            {
              user: testData.dummyUser('clients', { id: 17, roles: [role] }),
              collection: 'forms',
              operation: 'read',
            },
            bypassPermissions,
          ),
          role,
        ).toBe(true)
      }

      // The other side of the same list: `wemeditate-app` never got `forms`.
      expect(
        hasPermission(
          {
            user: testData.dummyUser('clients', { id: 18, roles: ['wemeditate-app-client'] }),
            collection: 'forms',
            operation: 'read',
          },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    it('grants read access to Videos in both wemeditate projects', () => {
      // Note: video-tags collection removed - now inline enum strings on Videos collection
      // wemeditate-web-client should have read access to videos
      const webClient = testData.dummyUser('clients', {
        id: 15,
        roles: ['wemeditate-web-client'],
      })

      expect(
        hasPermission(
          { user: webClient, collection: 'videos', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(true)

      // wemeditate-app-client should also have read access to videos
      const appClient = testData.dummyUser('clients', {
        id: 16,
        roles: ['wemeditate-app-client'],
      })

      expect(
        hasPermission(
          { user: appClient, collection: 'videos', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(true)
    })

    it('grants read access to app-cards for wemeditate-app-client', () => {
      const appClient = testData.dummyUser('clients', {
        id: 17,
        roles: ['wemeditate-app-client'],
      })

      expect(
        hasPermission(
          { user: appClient, collection: 'app-cards', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(true)
    })

    it('denies read access to app-cards for wemeditate-web-client', () => {
      const webClient = testData.dummyUser('clients', {
        id: 18,
        roles: ['wemeditate-web-client'],
      })

      expect(
        hasPermission(
          { user: webClient, collection: 'app-cards', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(false)
    })
  })

  describe('Concurrent Permission Checks', () => {
    it('handles concurrent permission checks without race conditions', async () => {
      // Permissions are computed from roles dynamically
      const managerUser = testData.dummyUser('managers', {
        id: 17,
        roles: { en: ['meditations-editor', 'web-translator'] },
      })

      // Simulate concurrent permission checks
      const checks = [
        hasPermission(
          { user: managerUser, locale: 'en', collection: 'meditations', operation: 'create' },
          bypassPermissions,
        ),
        hasPermission(
          {
            user: managerUser,
            locale: 'en',
            collection: 'pages',
            operation: 'update',
            field: { localized: true },
          },
          bypassPermissions,
        ),
        hasPermission(
          {
            user: managerUser,
            locale: 'en',
            collection: 'songs',
            operation: 'update',
            field: { localized: true },
          },
          bypassPermissions,
        ),
        hasPermission(
          { user: managerUser, locale: 'en', collection: 'images', operation: 'create' },
          bypassPermissions,
        ),
        hasPermission(
          { user: managerUser, locale: 'en', collection: 'narrators', operation: 'read' },
          bypassPermissions,
        ),
      ]

      const results = await Promise.all(checks.map((result) => Promise.resolve(result)))

      // All checks should succeed
      expect(results[0]).toBe(true) // meditations create
      expect(results[1]).toBe(true) // pages update (localized field)
      expect(results[2]).toBe(true) // songs update (localized field)
      expect(results[3]).toBe(true) // images create
      expect(results[4]).toBe(true) // narrators read (implicit)
    })
  })

  describe('hasAnyPermission() Function', () => {
    it('returns true if user has ANY of the specified operations (OR logic)', () => {
      // meditations-editor can create and update meditations, but not delete
      const editorUser = testData.dummyUser('managers', {
        id: 20,
        roles: { en: ['meditations-editor'] },
      })

      // Should return true - has create permission
      expect(
        hasAnyPermission(
          {
            user: editorUser,
            locale: 'en',
            collection: 'meditations',
            operations: ['create', 'update', 'delete'],
          },
          bypassPermissions,
        ),
      ).toBe(true)

      // Should return true - has update permission
      expect(
        hasAnyPermission(
          {
            user: editorUser,
            locale: 'en',
            collection: 'meditations',
            operations: ['delete', 'update'],
          },
          bypassPermissions,
        ),
      ).toBe(true)
    })

    it('returns false if user has NONE of the specified operations', () => {
      // meditations-editor cannot create/update/delete pages
      const editorUser = testData.dummyUser('managers', {
        id: 21,
        roles: { en: ['meditations-editor'] },
      })

      expect(
        hasAnyPermission(
          {
            user: editorUser,
            locale: 'en',
            collection: 'pages',
            operations: ['create', 'update', 'delete'],
          },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    it('works correctly for visibility checking (typical use case)', () => {
      // Translator can translate pages but not create/delete
      const translatorUser = testData.dummyUser('managers', {
        id: 22,
        roles: { en: ['web-translator'] },
      })

      // Has translate permission which grants localized field update
      // So hasAnyPermission with ['create', 'update', 'delete'] should be true
      // because translate implies update capability for localized fields
      expect(
        hasAnyPermission(
          {
            user: translatorUser,
            locale: 'en',
            collection: 'pages',
            operations: ['create', 'update', 'delete'],
          },
          bypassPermissions,
        ),
      ).toBe(true)

      // Manager with no roles should have no write access
      const noRolesUser = testData.dummyUser('managers', {
        id: 23,
        roles: { en: [] },
      })

      expect(
        hasAnyPermission(
          {
            user: noRolesUser,
            locale: 'en',
            collection: 'pages',
            operations: ['create', 'update', 'delete'],
          },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    it('respects admin bypass', () => {
      const adminUser = testData.dummyUser('managers', {
        id: 24,
        type: 'admin' as const,
      })

      // Admin should have all permissions
      expect(
        hasAnyPermission(
          {
            user: adminUser,
            collection: 'managers',
            operations: ['create', 'update', 'delete'],
          },
          bypassPermissions,
        ),
      ).toBe(true)
    })
  })

  describe('Draft Filtering for API Clients', () => {
    it('client cannot list draft documents', async () => {
      // Create admin manager for creating content
      const admin = await testData.createManager(payload, {
        name: 'Admin for Draft Test',
        type: 'admin' as const,
      })

      // Create a client with wemeditate-web-client role (has access to pages)
      const client = await testData.createClient(payload, admin.id, {
        label: 'Test API Client',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      // Create a draft page (default status is draft)
      const draftPage = await payload.create({
        collection: 'pages',
        data: createData<'pages'>({
          title: 'Draft Page for Client Test',
          content: createTestLexicalContent('Draft content'),
        }),
        user: { ...admin, collection: 'managers' },
      })

      expect(draftPage._status).toBe('draft')

      // Verify client object has collection property set correctly
      expect(client.collection).toBe('clients')

      // Query pages as client - draft should NOT appear
      // Note: overrideAccess: false is required to test access control with Local API
      const clientPages = await payload.find({
        collection: 'pages',
        select: idOnlySelect(),
        depth: 0,
        user: client,
        overrideAccess: false,
      })

      const draftIds = clientPages.docs.map((doc) => doc.id)
      expect(draftIds).not.toContain(draftPage.id)
    })

    it('client cannot access draft document by ID', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Draft ID Test',
        type: 'admin' as const,
      })

      const client = await testData.createClient(payload, admin.id, {
        label: 'Test API Client for ID Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      const draftPage = await payload.create({
        collection: 'pages',
        data: createData<'pages'>({
          title: 'Draft Page for ID Test',
          content: createTestLexicalContent('Draft content'),
        }),
        user: { ...admin, collection: 'managers' },
      })

      // Attempt to access by ID as client - should throw NotFound due to query constraint
      // Note: overrideAccess: false is required to test access control with Local API
      await expect(
        payload.findByID({
          collection: 'pages',
          id: draftPage.id,
          select: idOnlySelect(),
          depth: 0,
          user: client,
          overrideAccess: false,
        }),
      ).rejects.toThrow('Not Found')
    })

    it('client can access published documents', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Published Test',
        type: 'admin' as const,
      })

      const client = await testData.createClient(payload, admin.id, {
        label: 'Test API Client for Published Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      // Create and publish a page
      const draftPage = await payload.create({
        collection: 'pages',
        data: createData<'pages'>({
          title: 'Page to Publish',
          // A website key reads only the pages the website places.
          tags: ['wisdom'],
          content: createTestLexicalContent('Published content'),
        }),
        user: { ...admin, collection: 'managers' },
      })
      await placePages(payload, 'web', { tags: ['wisdom'] })

      // Publish the page
      const publishedPage = await payload.update({
        collection: 'pages',
        id: draftPage.id,
        data: {
          _status: 'published',
        },
        user: { ...admin, collection: 'managers' },
      })

      expect(publishedPage._status).toBe('published')

      // Query pages as client - published page SHOULD appear
      // Note: overrideAccess: false is required to test access control with Local API
      const clientPages = await payload.find({
        collection: 'pages',
        select: idOnlySelect(),
        depth: 0,
        user: client,
        overrideAccess: false,
      })

      const publishedIds = clientPages.docs.map((doc) => doc.id)
      expect(publishedIds).toContain(publishedPage.id)

      // Also test findByID
      const foundPage = await payload.findByID({
        collection: 'pages',
        id: publishedPage.id,
        select: idOnlySelect(),
        depth: 0,
        user: client,
        overrideAccess: false,
      })

      expect(foundPage).not.toBeNull()
      expect(foundPage?.id).toBe(publishedPage.id)
    })

    it('denies an unpublished (draft) client entirely (publish-gated auth)', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Draft Client Gate Test',
        type: 'admin' as const,
      })

      // The draft client carries a role that would normally grant page reads...
      const draftClient = await testData.createClient(payload, admin.id, {
        label: 'Draft (unpublished) API Client',
        roles: ['wemeditate-web-client'],
        enabled: false,
      })
      expect(draftClient.enabled).toBe(false)

      // ...but publish/unpublish is the auth gate, so the bypass denies it.
      expect(
        hasPermission(
          { user: draftClient, collection: 'pages', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(false)

      // A published page is therefore unreadable by the draft client.
      await payload.create({
        collection: 'pages',
        data: createData<'pages'>({
          title: 'Published Page Hidden From Draft Client',
          content: createTestLexicalContent('content'),
          _status: 'published',
        }),
        user: { ...admin, collection: 'managers' },
      })

      await expect(
        payload.find({
          collection: 'pages',
          select: idOnlySelect(),
          depth: 0,
          user: draftClient,
          overrideAccess: false,
        }),
      ).rejects.toThrow()
    })

    it('client can access draft page by ID for trusted preview requests', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Preview Draft Page Test',
        type: 'admin' as const,
      })

      const client = await testData.createClient(payload, admin.id, {
        label: 'Preview Client for Draft Page Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      const draftPage = await payload.create({
        collection: 'pages',
        data: createData<'pages'>({
          title: 'Draft Page for Trusted Preview',
          content: createTestLexicalContent('Draft preview content'),
        }),
        user: { ...admin, collection: 'managers' },
      })

      const previewReq = await createTrustedPreviewRequest(
        payload,
        client as unknown as PayloadRequest['user'],
      )

      const foundPage = await payload.findByID({
        collection: 'pages',
        id: draftPage.id,
        draft: true,
        select: { _status: true },
        depth: 0,
        user: client,
        req: previewReq,
        overrideAccess: false,
      })

      expect(foundPage.id).toBe(draftPage.id)
      expect(foundPage._status).toBe('draft')
    })

    it('wemeditate-app-client can read published app-cards', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for App Cards Test',
        type: 'admin' as const,
      })
      const client = await testData.createClient(payload, admin.id, {
        label: 'App Client for Cards Test',
        roles: ['wemeditate-app-client'],
        enabled: true,
      })

      const publishedCard = await testData.createAppCard(payload, {
        label: 'Published Card for Client Test',
        _status: 'published',
      })
      const draftCard = await testData.createAppCard(payload, {
        label: 'Draft Card for Client Test',
        _status: 'draft',
      })

      const clientCards = await payload.find({
        collection: 'app-cards',
        select: idOnlySelect(),
        depth: 0,
        user: client,
        overrideAccess: false,
      })

      const ids = clientCards.docs.map((doc) => doc.id)
      expect(ids).toContain(publishedCard.id)
      expect(ids).not.toContain(draftCard.id)
    })

    it('wemeditate-web-client cannot read app-cards', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Web Client Cards Test',
        type: 'admin' as const,
      })

      // Create a client with wemeditate-web-client role (no app-cards access)
      const client = await testData.createClient(payload, admin.id, {
        label: 'Web Client for Cards Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      // Attempt to list app-cards as web client - should throw Forbidden
      await expect(
        payload.find({
          collection: 'app-cards',
          select: idOnlySelect(),
          user: client,
          overrideAccess: false,
        }),
      ).rejects.toThrow()
    })

    describe('App content collection reads', () => {
      it('wemeditate-app-client can read lectures through normal RBAC', async () => {
        const admin = await testData.createManager(payload, {
          name: 'Admin for Lectures Read Test',
          type: 'admin' as const,
        })
        const client = await testData.createClient(payload, admin.id, {
          label: 'App Client for Lectures Read Test',
          roles: ['wemeditate-app-client'],
          enabled: true,
        })

        const lecture = await testData.createLecture(payload, undefined, {
          title: 'Published Lecture for Client RBAC Test',
        })

        const result = await payload.find({
          collection: 'lectures',
          select: idOnlySelect(),
          depth: 0,
          user: client,
          overrideAccess: false,
        })

        expect(result).toBeDefined()
        expect(Array.isArray(result.docs)).toBe(true)
        expect(result.docs.map((doc) => doc.id)).toContain(lecture.id)
      })
    })

    it('manager can access draft documents', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Manager Draft Test',
        type: 'admin' as const,
      })

      // Create a manager with read access to pages (via web-translator role)
      const manager = await testData.createManager(payload, {
        name: 'Manager for Draft Test',
        type: 'manager' as const,
        roles: { en: ['web-translator'] },
      })

      const draftPage = await payload.create({
        collection: 'pages',
        data: createData<'pages'>({
          title: 'Draft Page for Manager Test',
          content: createTestLexicalContent('Draft content'),
        }),
        user: { ...admin, collection: 'managers' },
      })

      // Query pages as manager - draft SHOULD appear
      // Note: overrideAccess: false is required to test access control with Local API
      const managerPages = await payload.find({
        collection: 'pages',
        user: { ...manager, collection: 'managers' },
        overrideAccess: false,
      })

      const draftIds = managerPages.docs.map((doc) => doc.id)
      expect(draftIds).toContain(draftPage.id)
    })

    it('admin can access draft documents', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Admin Draft Test',
        type: 'admin' as const,
      })

      const draftPage = await payload.create({
        collection: 'pages',
        data: createData<'pages'>({
          title: 'Draft Page for Admin Test',
          content: createTestLexicalContent('Draft content'),
        }),
        user: { ...admin, collection: 'managers' },
      })

      // Query pages as admin - draft SHOULD appear
      // Note: overrideAccess: false is required to test access control with Local API
      const adminPages = await payload.find({
        collection: 'pages',
        user: { ...admin, collection: 'managers' },
        overrideAccess: false,
      })

      const draftIds = adminPages.docs.map((doc) => doc.id)
      expect(draftIds).toContain(draftPage.id)
    })

    it('applies to meditations collection (another draft-enabled collection)', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Meditation Draft Test',
        type: 'admin' as const,
      })

      // Create a client with wemeditate-web-client role (has access to meditations)
      const client = await testData.createClient(payload, admin.id, {
        label: 'Test API Client for Meditation Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      // Create a draft meditation using testData helper (handles file upload)
      const draftMeditation = await testData.createMeditation(payload, undefined, {
        label: 'Draft Meditation for Client Test',
        locale: 'en',
      })

      expect(draftMeditation._status).toBe('draft')

      // Query meditations as client - draft should NOT appear
      // Note: overrideAccess: false is required to test access control with Local API
      const clientMeditations = await payload.find({
        collection: 'meditations',
        select: idOnlySelect(),
        depth: 0,
        user: client,
        overrideAccess: false,
      })

      const draftIds = clientMeditations.docs.map((doc) => doc.id)
      expect(draftIds).not.toContain(draftMeditation.id)

      // Manager should be able to see the draft
      const manager = await testData.createManager(payload, {
        name: 'Manager for Meditation Draft Test',
        type: 'manager' as const,
        roles: { en: ['meditations-editor'] },
      })

      // Note: overrideAccess: false is required to test access control with Local API
      const managerMeditations = await payload.find({
        collection: 'meditations',
        user: { ...manager, collection: 'managers' },
        overrideAccess: false,
      })

      const managerDraftIds = managerMeditations.docs.map((doc) => doc.id)
      expect(managerDraftIds).toContain(draftMeditation.id)
    })

    it('client can access draft meditation by ID for trusted preview requests', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Preview Draft Meditation Test',
        type: 'admin' as const,
      })

      const client = await testData.createClient(payload, admin.id, {
        label: 'Preview Client for Draft Meditation Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      const draftMeditation = await testData.createMeditation(payload, undefined, {
        label: 'Draft Meditation for Trusted Preview',
        locale: 'en',
      })

      const previewReq = await createTrustedPreviewRequest(
        payload,
        client as unknown as PayloadRequest['user'],
      )

      const foundMeditation = await payload.findByID({
        collection: 'meditations',
        id: draftMeditation.id,
        draft: true,
        select: { _status: true },
        depth: 0,
        user: client,
        req: previewReq,
        overrideAccess: false,
      })

      expect(foundMeditation.id).toBe(draftMeditation.id)
      expect(foundMeditation._status).toBe('draft')
    })

    it('does not affect non-draft collections', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Non-Draft Test',
        type: 'admin' as const,
      })

      const client = await testData.createClient(payload, admin.id, {
        label: 'Test API Client for Non-Draft Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      // Create a narrator (not a draft-enabled collection)
      const narrator = await testData.createNarrator(payload, {
        name: 'Test Narrator for Non-Draft Test',
      })

      // Client should be able to access narrators (no draft filtering)
      // Note: overrideAccess: false is required to test access control with Local API
      const clientNarrators = await payload.find({
        collection: 'narrators',
        select: idOnlySelect(),
        depth: 0,
        user: client,
        overrideAccess: false,
      })

      const narratorIds = clientNarrators.docs.map((doc) => doc.id)
      expect(narratorIds).toContain(narrator.id)
    })
  })

  describe('User Choices (user-choices) Access', () => {
    it('grants meditations-editor update access but not create or delete on user-choices', () => {
      const editorUser = testData.dummyUser('managers', {
        id: 200,
        roles: { en: ['meditations-editor'] },
      })

      // Implicit read via wemeditate-app project membership
      expect(
        hasPermission(
          { user: editorUser, locale: 'en', collection: 'user-choices', operation: 'read' },
          bypassPermissions,
        ),
      ).toBe(true)

      // Explicit update
      expect(
        hasPermission(
          { user: editorUser, locale: 'en', collection: 'user-choices', operation: 'update' },
          bypassPermissions,
        ),
      ).toBe(true)

      // No create or delete — editors can only edit existing tag assignments
      expect(
        hasPermission(
          { user: editorUser, locale: 'en', collection: 'user-choices', operation: 'create' },
          bypassPermissions,
        ),
      ).toBe(false)
      expect(
        hasPermission(
          { user: editorUser, locale: 'en', collection: 'user-choices', operation: 'delete' },
          bypassPermissions,
        ),
      ).toBe(false)
    })

    it('allows meditations-editor to update per-timing meditation fields but strips edits to other fields', async () => {
      // Seed tag with known admin-authored values
      const tag = await testData.createUserChoice(payload, {
        title: 'Original Category Title',
        color: '#AA0000',
        order: 5,
        isFeatured: true,
        timings: ['morning'],
      })

      const meditation = await testData.createMeditation(payload, undefined, {
        label: 'Seed Morning Meditation',
        locale: 'en',
        type: 'daily',
      })

      const editor = await testData.createManager(payload, {
        name: 'Editor for Field-Level Access Test',
        roles: { en: ['meditations-editor'] },
      })

      // Editor attempts to change title/color/order AND set morningMeditation.
      // Field-level access should silently drop the non-allowed edits.
      await payload.update({
        collection: 'user-choices',
        id: tag.id,
        data: {
          morningMeditation: meditation.id,
          title: 'Hijacked Title',
          color: '#00FF00',
          order: 99,
          isFeatured: false,
        },
        user: { ...editor, collection: 'managers' },
        overrideAccess: false,
      })

      const updated = await payload.findByID({
        collection: 'user-choices',
        id: tag.id,
        depth: 0,
      })

      // Allowed: morningMeditation updated
      expect(updated.morningMeditation).toBe(meditation.id)

      // Blocked: admin-authored fields unchanged
      expect(updated.title).toBe('Original Category Title')
      expect(updated.color).toBe('#AA0000')
      expect(updated.order).toBe(5)
      expect(updated.isFeatured).toBe(true)
    })

    it('allows admin managers to update any field on user-choices', async () => {
      const tag = await testData.createUserChoice(payload, {
        title: 'Admin-Editable Tag',
        color: '#112233',
        order: 10,
      })

      const admin = await testData.createManager(payload, {
        name: 'Admin for Field-Level Access Test',
        type: 'admin' as const,
      })

      await payload.update({
        collection: 'user-choices',
        id: tag.id,
        data: {
          title: 'Updated by Admin',
          color: '#445566',
          order: 20,
        },
        user: { ...admin, collection: 'managers' },
        overrideAccess: false,
      })

      const updated = await payload.findByID({
        collection: 'user-choices',
        id: tag.id,
        depth: 0,
      })

      expect(updated.title).toBe('Updated by Admin')
      expect(updated.color).toBe('#445566')
      expect(updated.order).toBe(20)
    })

    it('blocks meditations-editor from replacing the uploaded icon', async () => {
      const tag = await testData.createUserChoice(payload, { title: 'Locked Icon Tag' })

      const editor = await testData.createManager(payload, {
        name: 'Editor for Icon Replace Block Test',
        roles: { en: ['meditations-editor'] },
      })

      const replacementBuffer = fs.readFileSync(path.join(SAMPLE_FILES_DIR, 'icon-test.svg'))

      await expect(
        payload.update({
          collection: 'user-choices',
          id: tag.id,
          data: {},
          file: {
            data: replacementBuffer,
            mimetype: 'image/svg+xml',
            name: 'replacement.svg',
            size: replacementBuffer.length,
          },
          user: { ...editor, collection: 'managers' },
          overrideAccess: false,
        }),
      ).rejects.toMatchObject({
        status: 403,
        message: expect.stringMatching(/Only admins can replace the icon/),
      })
    })
  })

  describe('Slug field access', () => {
    // Use user-choices as the test collection: meditations-editor has explicit
    // update permission on it, and its update path has no blocking validation.
    it('prevents non-admin editors from changing a slug on update', async () => {
      const tag = await testData.createUserChoice(payload, { title: 'Slug Lock Test Tag' })
      const originalSlug = tag.slug

      const editor = await testData.createManager(payload, {
        name: 'Editor for Slug Lock Test',
        roles: { en: ['meditations-editor'] },
      })

      // Note: overrideAccess: false is required to test access control with Local API
      await payload.update({
        collection: 'user-choices',
        id: tag.id,
        data: { slug: 'should-not-change', generateSlug: false },
        user: { ...editor, collection: 'managers' },
        overrideAccess: false,
      })

      const refetched = await payload.findByID({ collection: 'user-choices', id: tag.id })
      expect(refetched.slug).toBe(originalSlug)
    })

    it('allows admin to change a slug', async () => {
      const admin = await testData.createManager(payload, {
        name: 'Admin for Slug Change Test',
        type: 'admin' as const,
      })

      const tag = await testData.createUserChoice(payload, { title: 'Admin Slug Change Tag' })

      // Note: overrideAccess: false is required to test access control with Local API
      await payload.update({
        collection: 'user-choices',
        id: tag.id,
        data: { slug: 'admin-changed-slug', generateSlug: false },
        user: { ...admin, collection: 'managers' },
        overrideAccess: false,
      })

      const refetched = await payload.findByID({ collection: 'user-choices', id: tag.id })
      expect(refetched.slug).toBe('admin-changed-slug')
    })
  })

  /**
   * Version history is EDIT authority (#719) — see `withDerivedGrants`
   * in `src/plugins/access/accessConfigs.ts` for what the rule is and why.
   *
   * Fixture assumptions, each checked against the real config rather than
   * assumed: `pages` and `app-cards` both enable `versions.drafts`
   * (`src/collections/Pages/Pages.ts`, `src/collections/AppCards/AppCards.ts`);
   * `sahaj-atlas`'s collection list omits `pages` entirely, `wemeditate-web`'s
   * includes it, and `wemeditate-app`'s includes `app-cards`
   * (`src/plugins/access/config/projects.ts`); `web-translator` grants
   * `translate` on `pages`, and `meditations-editor` grants nothing on
   * `app-cards` (`src/plugins/access/config/roles.ts`); `wm-web-translations`
   * enables drafts and no role grants `update` on it
   * (`src/globals/WeMeditateWebTranslations/WeMeditateWebTranslations.ts`).
   */
  describe('Version history access (readVersions)', () => {
    /** The `select` the original #719 probe used to clear the client query gate. */
    const versionSelect = { version: true } as const

    let versionAdmin: ManagerFixture
    let unpublishedPage: Awaited<ReturnType<typeof testData.createPage>>

    beforeAll(async () => {
      versionAdmin = await testData.createManager(payload, {
        name: 'Admin for Version History Test',
        type: 'admin' as const,
      })
      unpublishedPage = await testData.createPage(payload, { title: 'Unpublished secret' })
      expect(unpublishedPage._status).toBe('draft')
    })

    it('denies a client that cannot read the collection at all', async () => {
      const client = await testData.createClient(payload, versionAdmin.id, {
        label: 'Atlas Client for Version History Test',
        roles: ['sahaj-atlas-client'],
        enabled: true,
      })

      // The ordinary read is already Forbidden — this is the baseline the
      // versions read used to sail straight past.
      await expect(
        payload.find({
          collection: 'pages',
          select: idOnlySelect(),
          depth: 0,
          user: client,
          overrideAccess: false,
        }),
      ).rejects.toThrow()

      // The message matters: a bare `toThrow()` here would also pass for a 400
      // from the client `select` gate, or for an invalid query path — neither of
      // which is an access decision.
      await expect(
        payload.findVersions({
          collection: 'pages',
          select: versionSelect,
          depth: 0,
          user: client,
          overrideAccess: false,
        }),
      ).rejects.toThrow('You are not allowed to perform this action.')
    })

    it('denies a client that may read the collection but not edit it', async () => {
      // The wider blast radius: this client reads published pages every day.
      // Read authority must not carry version history with it.
      const client = await testData.createClient(payload, versionAdmin.id, {
        label: 'Web Client for Version History Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      const published = await payload.find({
        collection: 'pages',
        select: idOnlySelect(),
        depth: 0,
        user: client,
        overrideAccess: false,
      })
      expect(published.docs.map((doc) => doc.id)).not.toContain(unpublishedPage.id)

      await expect(
        payload.findVersions({
          collection: 'pages',
          select: versionSelect,
          depth: 0,
          user: client,
          overrideAccess: false,
        }),
      ).rejects.toThrow('You are not allowed to perform this action.')
    })

    it('still returns the rows to an admin manager', async () => {
      const versions = await payload.findVersions({
        collection: 'pages',
        where: { parent: { equals: unpublishedPage.id } },
        depth: 0,
        user: versionAdmin,
        overrideAccess: false,
      })

      expect(versions.totalDocs).toBeGreaterThan(0)
      expect(versions.docs.map((row) => row.version.title)).toContain('Unpublished secret')
    })

    it('lets a manager who may edit the collection read its versions', async () => {
      // `web-translator` holds `translate` on pages, which is update authority
      // for localized fields — so pages IS a collection they edit.
      const translator = await testData.createManager(payload, {
        name: 'Translator for Version History Test',
        roles: { en: ['web-translator'] },
      })

      const versions = await payload.findVersions({
        collection: 'pages',
        where: { parent: { equals: unpublishedPage.id } },
        depth: 0,
        locale: 'en',
        user: translator,
        overrideAccess: false,
      })

      expect(versions.totalDocs).toBeGreaterThan(0)
    })

    it('denies a manager who may read the collection but not edit it', async () => {
      // The middle case the rule exists for: `app-cards` is inside
      // `meditations-editor`'s project (so they read it) and carries no grant of
      // theirs (so they cannot edit it), and it enables drafts.
      //
      // NOT `web-translator` on `meditations`, the obvious pairing with the
      // test above. Payload maps `findVersions` onto the `read` hook operation,
      // so `filterMeditationsByLocale` appended `{ locale: { equals } }` to the
      // versions query, where that path does not exist — meditations'
      // `findVersions` threw QueryError for EVERY caller, `overrideAccess:
      // true` included, so a `rejects.toThrow()` there passed for the wrong
      // reason. Fixed in #745; `app-cards` stays the fixture here because it is
      // still the cleaner read-but-not-edit pairing.
      const editor = await testData.createManager(payload, {
        name: 'Read-Only Editor for Version History Test',
        roles: { en: ['meditations-editor'] },
      })

      // The ordinary read is permitted — that is what makes this the middle
      // case rather than a second copy of the denied-outright test above.
      await expect(
        payload.find({
          collection: 'app-cards',
          select: idOnlySelect(),
          depth: 0,
          locale: 'en',
          user: editor,
          overrideAccess: false,
        }),
      ).resolves.toBeTruthy()

      await expect(
        payload.findVersions({
          collection: 'app-cards',
          select: versionSelect,
          depth: 0,
          locale: 'en',
          user: editor,
          overrideAccess: false,
        }),
      ).rejects.toThrow('You are not allowed to perform this action.')
    })

    it('scopes a document manager to the versions of the documents they manage', async () => {
      // A `Where` from `update` describes DOCUMENTS; the versions query needs
      // the document id as `parent`. Untranslated, `{ id: { in: [pageId] } }`
      // matches version ROWS by their own primary key instead — a wrong answer
      // that still returns documents, which is why this asserts both halves.
      const editor = await testData.createManager(payload, {
        name: 'Page Editor for Version History Test',
        roles: [],
      })

      // ⚠ Offset the two sequences first. Page ids and version-row ids are
      // independent, and in a fresh schema where every page has exactly one
      // version they line up 1:1 — so the untranslated query returns the RIGHT
      // rows by coincidence and every assertion below passes with the
      // translation deleted. Each extra update writes another version row and
      // breaks the alignment. Verified by deleting the translation and watching
      // this case go red.
      const decoy = await testData.createPage(payload, { title: 'Version Row Offset Decoy' })
      for (const title of ['Offset One', 'Offset Two']) {
        await payload.update({ collection: 'pages', id: decoy.id, data: { title } })
      }

      const mine = await testData.createPage(payload, {
        title: 'Versioned Page I Manage',
        managers: [editor.id],
      })
      const theirs = await testData.createPage(payload, { title: 'Versioned Page I Do Not' })

      // The offset above is a fixture property, so pin it: if page and version
      // ids ever realign, this case silently stops testing the translation.
      const collidingRow = await payload.findVersions({
        collection: 'pages',
        where: { id: { equals: mine.id } },
        depth: 0,
        overrideAccess: true,
      })
      expect(collidingRow.totalDocs).toBe(1)
      expect(Number(collidingRow.docs[0]!.parent)).not.toBe(mine.id)

      const versions = await payload.findVersions({
        collection: 'pages',
        depth: 0,
        pagination: false,
        locale: 'en',
        user: editor,
        overrideAccess: false,
      })

      const parentIds = versions.docs.map((row) => row.parent)
      expect(parentIds).not.toContain(theirs.id)
      expect(new Set(parentIds)).toEqual(new Set([mine.id]))

      // The by-ID path, where the same collision is a live authorization bug.
      // `findVersionByID` calls access with the VERSION ROW's id, and
      // `collidingRow` is the row whose id equals `mine.id` while belonging to
      // a page the editor does not manage. Forward that id to `update` and
      // `userManagesDocument` loads page `mine.id`, which the editor DOES
      // manage — granting them a row of someone else's page.
      await expect(
        payload.findVersionByID({
          collection: 'pages',
          id: collidingRow.docs[0]!.id,
          depth: 0,
          locale: 'en',
          user: editor,
          overrideAccess: false,
        }),
      ).rejects.toThrow()

      // Same row, admin: proves the denial above is about the editor, not a
      // row that was unreadable anyway. Assert against the row's real parent,
      // not a named fixture — which page owns the colliding id depends on how
      // many versions earlier cases in this file wrote.
      const asAdmin = await payload.findVersionByID({
        collection: 'pages',
        id: collidingRow.docs[0]!.id,
        depth: 0,
        user: versionAdmin,
        overrideAccess: false,
      })
      expect(Number(asAdmin.parent)).toBe(Number(collidingRow.docs[0]!.parent))
    })

    it('translates a recursive `or` — a region manager reads its subtree, not outside', async () => {
      // Every other case here proves the translation for `{ id: { in } }`.
      // `events` is the one collection whose `update` returns a `Where` keyed on
      // something else: `scopeRegionSubtreeWrite` hands back
      // `{ or: [{ region: { in } }, { manager: { equals } }] }`, so this is the
      // only case exercising `appendVersionToQueryKey`'s recursion into `or` and
      // two `version.` paths at once.
      //
      // Untranslated it does not return the wrong rows — `region` is not a path
      // on `_events_v`, so the read throws `Cannot find field for path at
      // region` and both assertions fail. Verified by deleting the translation.
      //
      // NOT the `excludeFinishedEvents` trap either: that hook filters list
      // reads for `req.user.collection === 'clients'` only, so a manager's
      // versions read reaches the access layer unmodified.
      const filler = await testData.createManager(payload, {
        name: 'Atlas Filler for Version History Test',
        roles: [],
      })
      const listed = await testData.createManager(payload, {
        name: 'Atlas Manager for Version History Test',
        roles: [],
      })

      const createRegion = (data: RegionFixture) =>
        payload.create({
          collection: 'regions',
          data: createData<'regions'>({
            level: 'country',
            name: 'Region',
            mapboxId: `place.${Math.random().toString(36).slice(2)}`,
            managers: [filler.id],
            ...data,
          }),
          depth: 0,
          overrideAccess: true,
        })

      // Ownership sits on the country; the venue is reached through the
      // nested-docs `breadcrumbs` trail, which is what puts more than one id in
      // the `in` clause.
      const owned = await createRegion({
        level: 'country',
        name: 'VersionHistory Country',
        managers: [listed.id],
      })
      // The listing is the role, so the user has to be re-read once it exists.
      const atlasManager = await testData.authUser(payload, listed)
      const ownedCity = await createRegion({
        level: 'city',
        name: 'VersionHistory City',
        parent: owned.id,
      })
      const ownedVenue = await createRegion({
        level: 'venue',
        name: 'VersionHistory Venue',
        parent: ownedCity.id,
      })
      const otherCountry = await createRegion({
        level: 'country',
        name: 'VersionHistory Otherland',
      })
      const otherCity = await createRegion({
        level: 'city',
        name: 'VersionHistory Far City',
        parent: otherCountry.id,
      })
      const otherVenue = await createRegion({
        level: 'venue',
        name: 'VersionHistory Far Venue',
        parent: otherCity.id,
      })

      // `manager` is the filler on both, so the second half of the `or` matches
      // neither event — the region clause has to carry the whole decision.
      const createEvent = (data: FixtureOverrides<Event>) =>
        payload.create({
          collection: 'events',
          draft: true,
          data: createData<'events'>({
            eventType: 'offline',
            registrationMode: 'sahaj-atlas',
            manager: filler.id,
            ...data,
          }),
          depth: 0,
          overrideAccess: true,
        })

      const mine = await createEvent({
        region: ownedVenue.id,
        address: { street: 'Version Inside' },
      })
      const theirs = await createEvent({
        region: otherVenue.id,
        address: { street: 'Version Outside' },
      })

      const versions = await payload.findVersions({
        collection: 'events',
        depth: 0,
        pagination: false,
        locale: 'en',
        user: atlasManager,
        overrideAccess: false,
      })

      const parentIds = versions.docs.map((row) => Number(row.parent))
      expect(parentIds).toContain(mine.id)
      expect(parentIds).not.toContain(theirs.id)
    })

    it('applies the same rule to a global', async () => {
      // accessPlugin's globals branch spreads the same access config, so
      // `wm-web-translations` gets `readVersions` too. No role grants update on
      // it, so only the admin bypass reaches its history.
      await payload.updateGlobal({
        slug: 'wm-web-translations',
        data: {},
        user: versionAdmin,
        overrideAccess: false,
      })

      const asAdmin = await payload.findGlobalVersions({
        slug: 'wm-web-translations',
        depth: 0,
        user: versionAdmin,
        overrideAccess: false,
      })
      expect(asAdmin.totalDocs).toBeGreaterThan(0)

      const client = await testData.createClient(payload, versionAdmin.id, {
        label: 'Web Client for Global Version History Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })

      await expect(
        payload.findGlobalVersions({
          slug: 'wm-web-translations',
          depth: 0,
          user: client,
          overrideAccess: false,
        }),
      ).rejects.toThrow('You are not allowed to perform this action.')
    })

    it('leaves the live-preview draft exemption intact', async () => {
      // Preview reads drafts through `find`/`findByID` with `draft: true`,
      // which resolves against `read` — not through any versions operation. The
      // fix must not touch it.
      const client = await testData.createClient(payload, versionAdmin.id, {
        label: 'Preview Client for Version History Test',
        roles: ['wemeditate-web-client'],
        enabled: true,
      })
      const previewReq = await createTrustedPreviewRequest(
        payload,
        client as unknown as PayloadRequest['user'],
      )

      const previewed = await payload.findByID({
        collection: 'pages',
        id: unpublishedPage.id,
        draft: true,
        select: { _status: true },
        depth: 0,
        user: client,
        req: previewReq,
        overrideAccess: false,
      })

      expect(previewed.id).toBe(unpublishedPage.id)
      expect(previewed._status).toBe('draft')
    })
  })

  /**
   * ⚠ **The `unlock` suite is gone, and its grant is still enforced.** #840
   * removed `maxLoginAttempts`, so `managers` carries no `loginAttempts` or
   * `lockUntil` column to clear, and `disableLocalStrategy` makes both
   * `payload.login` and `payload.unlock` throw `Forbidden` — there is no state
   * left to drive the suite through. The derivation it defended (#748:
   * `unlock` comes from `update`, never from Payload's `Boolean(user)`
   * default) is asserted by `tests/unit/access-derived-grants.spec.ts`, which
   * needs no lockable account.
   */

  /**
   * Meditation writes are scoped to the editor's language (#980).
   *
   * Three things the fixtures assume, each read off the live config: `en` and
   * `fr` are configured locales (`src/lib/locales/index.ts`),
   * `meditations-editor` grants `create` and `update` on `meditations`
   * (`src/plugins/access/config/roles.ts`), and `Meditations.locale` is a
   * required select defaulting to the admin locale, not updatable by anyone
   * (`src/collections/Meditations/Meditations.ts`).
   *
   * ⚠ **Which half each route proves.** `testData.createManager` returns the
   * document as the create locale read it, so `user:` on a local-API call
   * carries a FLAT `roles` array that `extractRoles` grants in every locale.
   * A local-API case therefore proves the `Where`, never the per-locale role —
   * only a REST case does, because the auth strategy is what hydrates the
   * per-locale record (`localizedRolesAuth.ts`). The cases that turn on
   * holding a role in one locale and not another go through REST for that
   * reason.
   */
  describe('meditation writes scoped to the editor locale', () => {
    let frEditor: ManagerFixture
    let bilingualEditor: ManagerFixture
    let localeAdmin: ManagerFixture
    let enMeditation: Meditation
    let frMeditation: Meditation
    let asFrEditor: RestClient
    let deps: { narrator: number; thumbnail: number }

    /**
     * A create that runs through access control, as the French-only editor,
     * with the admin in French. `data.locale` is the language the new
     * meditation claims, which the editor is free to state wrongly.
     */
    const createAsFrEditor = (data: FixtureOverrides<Meditation>) =>
      testData.createMeditation(payload, deps, data, undefined, {
        user: frEditor,
        overrideAccess: false,
        locale: 'fr',
      })

    beforeAll(async () => {
      localeAdmin = await testData.createManager(payload, {
        name: 'Admin for Meditation Locale Scope Test',
        type: 'admin' as const,
      })
      frEditor = await testData.createManager(payload, {
        name: 'French Editor for Meditation Locale Scope Test',
        roles: { fr: ['meditations-editor'] },
      })
      bilingualEditor = await testData.createManager(payload, {
        name: 'Bilingual Editor for Meditation Locale Scope Test',
        roles: { en: ['meditations-editor'], fr: ['meditations-editor'] },
      })
      asFrEditor = await createRestClientAs(env, frEditor)

      deps = {
        narrator: (
          await testData.createNarrator(payload, { name: 'Narrator for Meditation Locale Scope' })
        ).id,
        thumbnail: (
          await testData.createMeditationThumbnail(
            payload,
            { alt: 'Thumbnail for Meditation Locale Scope', hidden: false },
            'image-1050x700.webp',
          )
        ).id,
      }

      // `Meditations.frames` demands at least one frame on every UPDATE, so a
      // frameless fixture would fail validation before any of these cases
      // reached their assertion.
      const frame = await testData.createFrame(payload, { label: 'Locale Scope Frame' })
      const withFrame = [{ id: frame.id, timestamp: 0 }] as unknown as Meditation['frames']

      enMeditation = await testData.createMeditation(payload, deps, {
        label: 'English Meditation for Locale Scope Test',
        locale: 'en',
        frames: withFrame,
      })
      frMeditation = await testData.createMeditation(payload, deps, {
        label: 'French Meditation for Locale Scope Test',
        locale: 'fr',
        frames: withFrame,
      })
    })

    it('refuses an fr-only editor the update of an en meditation', async () => {
      await expect(
        payload.update({
          collection: 'meditations',
          id: enMeditation.id,
          locale: 'fr',
          data: { label: 'Hijacked by a French editor' },
          user: frEditor,
          overrideAccess: false,
        }),
      ).rejects.toThrow('You are not allowed to perform this action.')

      const unchanged = await payload.findByID({
        collection: 'meditations',
        id: enMeditation.id,
        depth: 0,
      })
      expect(unchanged.label).toBe('English Meditation for Locale Scope Test')
    })

    it('refuses the same update over REST, in either admin locale', async () => {
      // REST is where `req.locale` is DERIVED from the query string, which a
      // hand-built `req` cannot show (#701).
      const refused = await asFrEditor(`/api/meditations/${enMeditation.id}?locale=fr`, {
        method: 'PATCH',
        json: { label: 'Hijacked over REST' },
      })
      expect(refused.status).toBe(403)

      // `?locale=en` is refused one layer earlier — this editor holds no
      // English role, so `hasPermission` denies before any scoping runs.
      const refusedInEnglish = await asFrEditor(`/api/meditations/${enMeditation.id}?locale=en`, {
        method: 'PATCH',
        json: { label: 'Hijacked over REST in English' },
      })
      expect(refusedInEnglish.status).toBe(403)
    })

    it('lets an fr-only editor update an fr meditation', async () => {
      const updated = await payload.update({
        collection: 'meditations',
        id: frMeditation.id,
        locale: 'fr',
        data: { label: 'Meditation renamed by the French editor' },
        user: frEditor,
        overrideAccess: false,
      })

      expect(updated.label).toBe('Meditation renamed by the French editor')
    })

    it('lets an fr-only editor create an fr meditation', async () => {
      const stated = await createAsFrEditor({ locale: 'fr' })
      expect(stated.locale).toBe('fr')
    })

    it('refuses an fr-only editor a create in another language', async () => {
      await expect(createAsFrEditor({ locale: 'en' })).rejects.toThrow(
        'You are not allowed to perform this action.',
      )
    })

    it('refuses a duplicate of an en meditation, which states no locale', async () => {
      // `duplicate` reaches `create` with an empty `data`, then clones the
      // SOURCE document's locale rather than taking the field's default — so
      // the access function cannot see the language and
      // `restrictCreateToRequestLocale` is what refuses it.
      // Counted either side of the attempt rather than against a fixture
      // label, which a sibling case rewrites when IT fails.
      const englishBefore = await payload.count({ collection: 'meditations', locale: 'en' })

      const refused = await asFrEditor(`/api/meditations/${enMeditation.id}/duplicate?locale=fr`, {
        method: 'POST',
        json: {},
      })
      expect(refused.status).toBe(403)

      const englishAfter = await payload.count({ collection: 'meditations', locale: 'en' })
      expect(englishAfter.totalDocs).toBe(englishBefore.totalDocs)
    })

    it('lets an fr-only editor read fr version history but not en', async () => {
      await payload.update({
        collection: 'meditations',
        id: enMeditation.id,
        locale: 'en',
        data: { label: 'English Meditation, second version' },
        user: localeAdmin,
        overrideAccess: false,
      })

      const versions = await payload.findVersions({
        collection: 'meditations',
        depth: 0,
        pagination: false,
        locale: 'fr',
        user: frEditor,
        overrideAccess: false,
      })

      const parentIds = versions.docs.map((row) => Number(row.parent))
      expect(parentIds).toContain(frMeditation.id)
      expect(parentIds).not.toContain(enMeditation.id)
    })

    it('binds a bilingual editor to the admin locale they are working in', async () => {
      // Over REST, so the role record really is per locale (see the docblock).
      // This editor holds `meditations-editor` in both, so the admin locale is
      // the only thing deciding which meditation they may save.
      const asBilingual = await createRestClientAs(env, bilingualEditor)

      const inEnglish = await asBilingual(`/api/meditations/${enMeditation.id}?locale=en`, {
        method: 'PATCH',
        json: { label: 'Renamed in English' },
      })
      expect(inEnglish.status).toBe(200)

      const inFrench = await asBilingual(`/api/meditations/${enMeditation.id}?locale=fr`, {
        method: 'PATCH',
        json: { label: 'Renamed in the wrong language' },
      })
      expect(inFrench.status).toBe(403)

      const kept = await payload.findByID({
        collection: 'meditations',
        id: enMeditation.id,
        depth: 0,
      })
      expect(kept.label).toBe('Renamed in English')
    })

    it('leaves an admin editing any meditation in any admin locale', async () => {
      const inFrench = await payload.update({
        collection: 'meditations',
        id: enMeditation.id,
        locale: 'fr',
        data: { label: 'Renamed by an admin in French' },
        user: localeAdmin,
        overrideAccess: false,
      })
      expect(inFrench.label).toBe('Renamed by an admin in French')

      const inEnglish = await payload.update({
        collection: 'meditations',
        id: frMeditation.id,
        locale: 'en',
        data: { label: 'Renamed by an admin in English' },
        user: localeAdmin,
        overrideAccess: false,
      })
      expect(inEnglish.label).toBe('Renamed by an admin in English')
    })

    it('leaves narrator access alone — every language shares them', async () => {
      const narrator = await testData.createNarrator(payload, {
        name: 'Narrator for Meditation Locale Scope Test',
      })

      const updated = await payload.update({
        collection: 'narrators',
        id: narrator.id,
        locale: 'fr',
        data: { name: 'Narrator renamed by the French editor' },
        user: frEditor,
        overrideAccess: false,
      })

      expect(updated.name).toBe('Narrator renamed by the French editor')
    })

    it('still offers the Create button, which asks with no locale at all', async () => {
      // The collection-level capability check carries no document and no data,
      // which is why `scopeLocaleWrite` allows an absent `locale`. Deny it
      // there and a per-locale editor could create nothing.
      const capability = await asFrEditor('/api/meditations/access?locale=fr', { method: 'POST' })
      expect(capability.body.create).toBe(true)
    })

    it('withholds the edit view Save button on an en meditation', async () => {
      // Document permissions resolve a `Where` against the real document
      // (`getEntityPermissions`, `fetchData: true`), so the admin UI follows
      // this access function. `sanitizePermissions` drops a denied key.
      const onEnglish = await asFrEditor(`/api/meditations/access/${enMeditation.id}?locale=fr`, {
        method: 'POST',
      })
      // `read` is the control: the request authenticated and the editor still
      // sees the document, so only the edit authority was withheld.
      expect(onEnglish.body.read).toBeTruthy()
      expect(onEnglish.body.update).toBeUndefined()

      const onFrench = await asFrEditor(`/api/meditations/access/${frMeditation.id}?locale=fr`, {
        method: 'POST',
      })
      expect((onFrench.body.update as { permission?: boolean }).permission).toBe(true)
    })
  })

  /**
   * A top-level `locale` column IS the document's own language, and its
   * presence is the whole opt-in to write scoping. Nothing declares that per
   * collection, so this is what keeps the invariant honest: it names every
   * collection carrying the column and goes red when another appears. A column
   * that means something else needs its own name — `Clients.language`,
   * `imports.uploadLocale` — rather than a scope nobody asked for
   * (`docs/rules/access.md`).
   *
   * `flattenedFields` is the queryable top-level path set, so `lectures` is
   * absent from it — its `locale` sits in `subtitles` rows, which no top-level
   * rule reaches.
   *
   * ⚠ Confirming a new column is a language is not the whole job: the locale
   * branch in `createAccessConfig` returns before the `user-submissions` one,
   * so a `locale` column on that collection would replace
   * `managerSubmissionScope`'s row restriction with a language clause. Read the
   * branch order there before you widen this list.
   */
  describe('a top-level locale column is the document language', () => {
    const carryingLocale = () =>
      payload.config.collections.filter((collection) =>
        collection.flattenedFields.some((field) => 'name' in field && field.name === 'locale'),
      )

    it('names every collection carrying one', () => {
      expect(
        carryingLocale()
          .map((collection) => collection.slug)
          .sort(),
      ).toEqual(['meditations'])
    })

    it('scopes the writes of the one that carries it', () => {
      const meditations = carryingLocale().find((collection) => collection.slug === 'meditations')!

      expect(isLocaleScopedCollection(meditations.flattenedFields)).toBe(true)
    })
  })
})
