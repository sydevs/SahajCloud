/**
 * Who may read a `clients` row (#822), and who may write one (#827).
 *
 * Three layers, and none does another's job:
 *
 * - `clients` sits in no project, so implicit read never
 *   hands every published key every other service's document;
 * - `Clients.apiKey` carries `managersOnlyFieldAccess`. Payload 3.90+ strips a
 *   stored key from every read itself, so the lock now matters for its write
 *   half, and as the last gate on `POST /:id/api-key/reveal` — the one way left to
 *   read a key back;
 * - the self-access bypass grants a client `read` alone, so the same own-row
 *   answer that boots the widget no longer lets it rewrite its own operator
 *   configuration (#827).
 *
 * ⚠ Every read case here goes through real access control, and the other
 * client's fixture **stores an actual key**. A probe against a client with no
 * `apiKey` set returns `null` for it either way, which reads exactly like a
 * protected field and passes with the hole wide open.
 *
 * ⚠ The write cases assert by **reading the row back** at `overrideAccess:
 * true`, never by the status. A refusal is a 403 when it is collection-level
 * and a silent strip out of a `200` when it is field-level, so only the row
 * says which happened — and a status assertion passed against the open hole
 * for as long as `apiKey` was the one locked field.
 */
import type { Payload, PayloadRequest } from 'payload'

import { handleEndpoints } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { loadInstallRecord } from '@/components/admin/InstallGuide/installRecord'
import { getRegionOwners } from '@/lib/atlas/regionOwners'
import { EMPTY_PAGE_RECORD } from '@/lib/clients/verification'
import type { Client, ClientMapPages, Manager } from '@/payload-types'
import { getPgPool, quotedDbSchema } from '@/plugins/usage'

import { createRestClientAs, type RestClient } from '../utils/restRequest'
import { testData } from '../utils/testData'
import { createClientAuthenticatedRequest, createTestEnvironment } from '../utils/testHelpers'

/** The reader's own key. Plaintext, because `restGet` authenticates with it. */
const ATLAS_API_KEY = 'atlas-widget-key-for-clients-access-spec'
/** The credential this whole ticket is about not disclosing. */
const OTHER_API_KEY = 'SECRET-OTHER-SERVICE-KEY-12345'
/** The key on the row every #827 write case attacks. Its own, never the reader's. */
const WRITER_API_KEY = 'atlas-self-update-key-for-clients-access-spec'
/** Seeded so a zeroing PATCH has a distinguishable value to fail against. */
const WRITER_FIRST_REQUEST_AT = '2026-01-02T03:04:05.000Z'
/** The address inside the reader's own imported row (#1231). */
const IMPORTED_EMAIL = 'imported-contact@example.com'

describe('Clients access', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let config: Awaited<ReturnType<typeof createTestEnvironment>>['config']
  let adminManager: Manager
  let listedManager: Manager
  let outsideManager: Manager
  let atlasClient: Client
  let otherClient: Client
  let writerClient: Client
  let managedClient: Client
  let unownedRegion: number
  let managedRegion: number

  /** A published `sahaj-atlas-client`, the key that ships in the browser. */
  const atlasReq = (): PayloadRequest =>
    ({
      ...createClientAuthenticatedRequest(atlasClient.id, ATLAS_API_KEY, ['sahaj-atlas-client']),
      payload,
      routeParams: {},
      context: {},
    }) as unknown as PayloadRequest

  /** A fresh request each call, so a per-request memo starts empty. */
  const bareReq = (): PayloadRequest =>
    ({
      payload,
      headers: new Headers(),
      routeParams: {},
      locale: 'en',
      context: {},
    }) as unknown as PayloadRequest

  const managerReq = (manager: Manager): PayloadRequest =>
    ({
      ...bareReq(),
      user: { ...manager, collection: 'managers' },
    }) as unknown as PayloadRequest

  /** A real REST call, authenticated by a client's own API key. */
  async function rest(
    path: string,
    init: { method?: string; json?: unknown; apiKey?: string } = {},
  ): Promise<{ status: number; body: unknown }> {
    const headers: Record<string, string> = {
      Authorization: `clients API-Key ${init.apiKey ?? ATLAS_API_KEY}`,
    }
    if (init.json !== undefined) headers['Content-Type'] = 'application/json'
    const response = await handleEndpoints({
      config,
      request: new Request(`http://localhost:3000${path}`, {
        method: init.method ?? 'GET',
        headers,
        body: init.json === undefined ? undefined : JSON.stringify(init.json),
      }),
    })
    return { status: response.status, body: await response.json() }
  }

  const restGet = (path: string) => rest(path)

  /** The admin's session, for reading a stored key back through `reveal`. */
  let adminRest: RestClient

  /** What the row actually stores — the only read-back left since 3.90. */
  async function storedKey(id: number): Promise<unknown> {
    const { status, body } = await adminRest(`/api/clients/${id}/api-key/reveal`, {
      method: 'POST',
    })
    expect(status).toBe(200)
    return body.apiKey
  }

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    config = env.config
    adminManager = env.adminUser
    adminRest = await createRestClientAs({ payload, config }, adminManager)

    listedManager = await testData.createManager(payload, {
      name: 'Listed Manager',
      roles: [],
    })
    outsideManager = await testData.createManager(payload, {
      name: 'Outside Manager',
      roles: [],
    })

    atlasClient = await testData.createClient(payload, adminManager.id, {
      label: 'Atlas Widget',
      roles: ['sahaj-atlas-client'],
      // Payload returns `apiKey: null` from a create — the column is encrypted —
      // so `restGet` needs the plaintext value it was seeded with.
      apiKey: ATLAS_API_KEY,
      // The imported row both self-reads below must not hand back. A client
      // with none would pass either case with the column wide open.
      legacyId: 9004,
      legacyData: { source_id: 9004, contact_email: IMPORTED_EMAIL },
    })
    otherClient = await testData.createClient(payload, listedManager.id, {
      label: 'OTHER SERVICE',
      roles: ['wemeditate-web-client'],
      managers: [listedManager.id],
      apiKey: OTHER_API_KEY,
    })

    // Neither is claimed, so `validateCanonicalOwnership` accepts a first
    // enable on either — the bypass is what refuses the client's, not the hook.
    unownedRegion = await testData.createRegionNode(payload, {
      prefix: 'clients-access',
      slug: 'selfupdatia',
      level: 'country',
    })
    managedRegion = await testData.createRegionNode(payload, {
      prefix: 'clients-access',
      slug: 'managedia',
      level: 'country',
    })

    const writerFields = {
      roles: ['sahaj-atlas-client'] as Client['roles'],
      // Set on purpose: a service with no domain already allows every origin,
      // so clearing it would be indistinguishable from the write failing.
      site: { domain: 'atlas-self-update.example' },
      usage: {
        highUsageDays: 9,
        totalRequests: 4242,
        firstRequestAt: WRITER_FIRST_REQUEST_AT,
      },
    }
    writerClient = await testData.createClient(payload, adminManager.id, {
      ...writerFields,
      label: 'Self Update Probe',
      apiKey: WRITER_API_KEY,
    })
    // The manager counterpart writes a row of its own. Sharing one would make
    // every refusal above depend on running before it.
    managedClient = await testData.createClient(payload, adminManager.id, {
      ...writerFields,
      label: 'Manager Written Probe',
    })
  })

  afterAll(async () => {
    await cleanup()
  })

  describe('the field lock on apiKey', () => {
    it('keeps a client out of its own key, which restriction cannot', async () => {
      const own = (await payload.findByID({
        collection: 'clients',
        id: atlasClient.id,
        depth: 0,
        overrideAccess: false,
        req: atlasReq(),
      })) as Client

      // Self-access allows the read, so the document itself must come back — an
      // assertion that only proved the read failed would prove nothing here.
      expect(own.label).toBe('Atlas Widget')
      expect(own.apiKey).toBeUndefined()
    })

    it('answers GET /api/clients/me with the boot fields and no key', async () => {
      // The widget's own boot read, field for field: `getClient` in
      // sydevs/SahajAtlasWeb `src/config/api/fetch.ts` selects these at depth 1
      // and populates `regions`. `apiKey` is added here so the refusal is the
      // assertion rather than an absent request.
      const { status, body } = await restGet(
        '/api/clients/me?depth=1&select[title]=true&select[color1]=true&select[color2]=true' +
          '&select[color3]=true&select[allowedDomains]=true&select[clientId]=true' +
          '&select[region]=true&select[canonical]=true&select[apiKey]=true',
      )

      expect(status).toBe(200)
      const user = (body as { user: Client | null }).user
      expect(user?.id).toBe(atlasClient.id)
      expect(user?.apiKey).toBeUndefined()
      expect(JSON.stringify(body)).not.toContain(ATLAS_API_KEY)
    })

    it('leaves a manager reading and regenerating a key alone', async () => {
      // Its own row, so nothing later in the file depends on restoring a value
      // this case overwrites.
      const rotating = await testData.createClient(payload, adminManager.id, {
        label: 'Rotating Service',
        apiKey: 'ROTATING-SERVICE-KEY-BEFORE',
      })

      // A plain read never carries the key, even for a manager — only whether
      // one exists. Reading it back is `reveal`'s job.
      const read = (await payload.findByID({
        collection: 'clients',
        id: rotating.id,
        depth: 0,
        overrideAccess: false,
        req: managerReq(adminManager),
      })) as Client
      expect(read.apiKey).toBeUndefined()
      expect(read.hasAPIKey).toBe(true)
      expect(await storedKey(rotating.id)).toBe('ROTATING-SERVICE-KEY-BEFORE')

      await payload.update({
        collection: 'clients',
        id: rotating.id,
        data: { apiKey: 'ROTATING-SERVICE-KEY-AFTER' },
        overrideAccess: false,
        req: managerReq(adminManager),
      })
      expect(await storedKey(rotating.id)).toBe('ROTATING-SERVICE-KEY-AFTER')
    })

    describe('the reveal endpoint', () => {
      it('reveals a key to a manager listed on the service', async () => {
        const listedRest = await createRestClientAs({ payload, config }, listedManager)
        const { status, body, headers } = await listedRest(
          `/api/clients/${otherClient.id}/api-key/reveal`,
          {
            method: 'POST',
          },
        )
        expect(status).toBe(200)
        expect(body.apiKey).toBe(OTHER_API_KEY)
        expect(headers.get('cache-control')).toBe('no-store')
      })

      it('refuses a manager who does not manage the service', async () => {
        const outsideRest = await createRestClientAs({ payload, config }, outsideManager)
        const { status, raw } = await outsideRest(`/api/clients/${otherClient.id}/api-key/reveal`, {
          method: 'POST',
        })
        expect(status).not.toBe(200)
        expect(raw).not.toContain(OTHER_API_KEY)
      })

      it('refuses a client key, its own row included', async () => {
        // The browser-shipped key is the one caller this must never answer.
        for (const id of [atlasClient.id, otherClient.id]) {
          const { status, body } = await rest(`/api/clients/${id}/api-key/reveal`, {
            method: 'POST',
          })
          expect(status).toBe(403)
          expect(JSON.stringify(body)).not.toContain(ATLAS_API_KEY)
          expect(JSON.stringify(body)).not.toContain(OTHER_API_KEY)
        }
      })
    })

    it('hands back no key from POST /api/clients/refresh-token', async () => {
      // ⚠ The second self-read, and the one field access alone does not cover.
      // Payload's `refreshOperation` re-reads the document with `findByID` and
      // no `overrideAccess: false`, so it defaults to true and every field lock
      // is skipped — unlike `meOperation`, which passes the flag. The collection
      // `afterRead` hook is what closes it. `disableLocalStrategy` does not:
      // `refresh` is the one auth operation that does not refuse on that flag.
      const { status, body } = await rest('/api/clients/refresh-token', { method: 'POST' })

      expect(status).toBe(200)
      expect(JSON.stringify(body)).not.toContain(ATLAS_API_KEY)
      expect((body as { user?: Client }).user?.apiKey).toBeUndefined()
    })

    it('hands back no legacyData from either self-read (#1231)', async () => {
      // The same two operations, one column later: `legacyData` is the import's
      // source row verbatim, locked to admins in `legacyMigrationFields()`.
      // `legacyId` keeps no lock, so its presence says the refusal is the
      // column rather than a failed read.
      const me = await restGet(
        '/api/clients/me?depth=0&select[label]=true&select[legacyId]=true&select[legacyData]=true',
      )
      expect(me.status).toBe(200)
      const user = (me.body as { user: Client | null }).user
      expect(user?.legacyId).toBe(9004)
      expect(user?.legacyData).toBeUndefined()

      const refreshed = await rest('/api/clients/refresh-token', { method: 'POST' })
      expect(refreshed.status).toBe(200)
      expect((refreshed.body as { user?: Client }).user?.legacyData).toBeUndefined()

      expect(JSON.stringify([me.body, refreshed.body])).not.toContain(IMPORTED_EMAIL)
    })

    it('refuses a client rewriting its own key', async () => {
      // The property, not the layer: a browser-shipped key never pins the
      // credential to a value the attacker chose. #822 held that with the field
      // lock below, under a self-access grant #827 has since withdrawn — so the
      // refusal is now collection-level and the lock is the layer beneath it.
      // Either way the read-back is what says whether the write took.
      await rest(`/api/clients/${atlasClient.id}`, {
        method: 'PATCH',
        json: { apiKey: 'ATTACKER-CHOSEN-KEY' },
      })

      expect(await storedKey(atlasClient.id)).toBe(ATLAS_API_KEY)
    })

    it('sanitizes clients to exactly one apiKey field', () => {
      // The nesting trap in `Clients.ts` — a mis-placed override appends the
      // base field instead of merging with it.
      const names = payload.collections.clients.config.flattenedFields.map((field) =>
        'name' in field ? field.name : null,
      )
      expect(names.filter((name) => name === 'apiKey')).toHaveLength(1)
    })
  })

  describe('the collection restriction', () => {
    it('refuses a published client the clients collection outright', async () => {
      await expect(
        payload.find({
          collection: 'clients',
          depth: 0,
          pagination: false,
          overrideAccess: false,
          req: atlasReq(),
        }),
      ).rejects.toThrow()
    })

    it('refuses it with no select, the shape no gate requires one for', async () => {
      // `clients` is outside the usage plugin (`usagePlugin.ts`), so none of the
      // four client gates run here — a bare read needs no query shaping at all.
      const { status, body } = await restGet('/api/clients')

      expect(status).toBe(403)
      expect(JSON.stringify(body)).not.toContain(OTHER_API_KEY)
    })

    it('refuses another client by id', async () => {
      await expect(
        payload.findByID({
          collection: 'clients',
          id: otherClient.id,
          depth: 0,
          overrideAccess: false,
          req: atlasReq(),
        }),
      ).rejects.toThrow()
    })

    it('populates no key through sy-atlas-config at depth 1', async () => {
      await payload.updateGlobal({
        slug: 'sy-atlas-config',
        data: { availableLocales: ['en'], canonicalFallbackClient: otherClient.id },
        overrideAccess: true,
      })

      const global = await payload.findGlobal({
        slug: 'sy-atlas-config',
        depth: 1,
        // Globals are inside the usage plugin, so its select gate applies here.
        select: { canonicalFallbackClient: true },
        overrideAccess: false,
        req: atlasReq(),
      })

      const fallback = (global as { canonicalFallbackClient?: Client | number | null })
        .canonicalFallbackClient
      // A bare id is the pass: population runs under the caller's grants, and the
      // caller no longer reaches `clients`.
      const populatedKey =
        typeof fallback === 'object' && fallback !== null ? fallback.apiKey : undefined
      expect(populatedKey).toBeUndefined()
      expect(JSON.stringify(global)).not.toContain(OTHER_API_KEY)
    })

    it('still lets a listed manager read and update that service', async () => {
      const { docs } = (await payload.find({
        collection: 'clients',
        depth: 0,
        pagination: false,
        overrideAccess: false,
        req: managerReq(listedManager),
      })) as { docs: Client[] }

      expect(docs.map((doc) => doc.id)).toEqual([otherClient.id])

      const updated = (await payload.update({
        collection: 'clients',
        id: otherClient.id,
        data: { language: 'fr' },
        overrideAccess: false,
        req: managerReq(listedManager),
      })) as Client
      expect(updated.language).toBe('fr')
    })

    it('keeps the Atlas tab unwritable for a service without the atlas role', async () => {
      // The tab is hidden there, and a hidden tab runs no validation, so an
      // unchecked colour or reply-to address could otherwise land.
      await payload.update({
        collection: 'clients',
        id: otherClient.id,
        data: { supportEmail: 'not-an-address', color1: 'red' },
        overrideAccess: false,
        req: managerReq(listedManager),
      })
      const after = await payload.findByID({
        collection: 'clients',
        id: otherClient.id,
        depth: 0,
        overrideAccess: true,
      })
      expect(after.supportEmail ?? null).toBeNull()
      expect(after.color1 ?? null).toBeNull()
    })

    it('keeps a listed manager out of the admin-only Config fields', async () => {
      // A field-level refusal strips the value out of a 200, so the row is
      // what says it held (see the header).
      await payload.update({
        collection: 'clients',
        id: otherClient.id,
        data: {
          label: 'OTHER SERVICE, SELF-RENAMED',
          notes: 'Written by its own manager',
          roles: ['wemeditate-web-client', 'sahaj-atlas-client'],
          managers: [listedManager.id, outsideManager.id],
          enabled: false,
          // The region an admin gives a service decides which links it may own,
          // so it is locked like the rest, and so is everything the server
          // writes about the service.
          region: unownedRegion,
          canonical: { owned: true },
          usage: { totalRequests: 0 },
        },
        overrideAccess: false,
        req: managerReq(listedManager),
      })

      const row = (await payload.findByID({
        collection: 'clients',
        id: otherClient.id,
        depth: 0,
        overrideAccess: true,
      })) as Client
      expect(row.label).not.toBe('OTHER SERVICE, SELF-RENAMED')
      expect(row.notes ?? null).toBeNull()
      expect(row.roles).toEqual(['wemeditate-web-client'])
      expect(row.managers).toEqual([listedManager.id])
      expect(row.enabled).toBe(true)
      expect(row.region ?? null).toBeNull()
      expect(row.canonical?.owned ?? false).toBe(false)
    })

    it('keeps raw-SQL usage counters through a manager’s save of the service', async () => {
      // The usage plugin writes counters straight to the row. While `clients`
      // had drafts, every save rebuilt the row from its latest version row,
      // which that write never reaches — so any save quietly reverted them.
      // The same pool and schema the plugin writes through.
      const req = { payload } as PayloadRequest
      await getPgPool(req)!.query(
        `UPDATE ${quotedDbSchema(req)}.clients SET usage_daily_requests = 77 WHERE id = $1`,
        [otherClient.id],
      )
      await payload.update({
        collection: 'clients',
        id: otherClient.id,
        data: { language: 'de' },
        overrideAccess: false,
        req: managerReq(listedManager),
      })

      const row = (await payload.findByID({
        collection: 'clients',
        id: otherClient.id,
        depth: 0,
        overrideAccess: true,
      })) as Client
      expect(row.language).toBe('de')
      expect(row.usage?.dailyRequests).toBe(77)
    })

    it('gives a manager listed on nothing no clients at all', async () => {
      await expect(
        payload.find({
          collection: 'clients',
          depth: 0,
          pagination: false,
          overrideAccess: false,
          req: managerReq(outsideManager),
        }),
      ).rejects.toThrow()
    })
  })

  describe('the self-update lock', () => {
    /**
     * A PATCH the writer client signs with its own key, as the browser could.
     *
     * Every case ignores the status and asserts the row instead. The first one
     * pins the 403 once, to record that the refusal is the collection-level
     * grant rather than five fields stripped out of a 200 — asserting it in
     * every case would make a partial regression fail on the wrong line.
     */
    const patchSelf = (json: unknown) =>
      rest(`/api/clients/${writerClient.id}`, { method: 'PATCH', json, apiKey: WRITER_API_KEY })

    /** The committed row. `overrideAccess: true`, because the PATCH is the thing under test. */
    const readWriter = async () =>
      (await payload.findByID({
        collection: 'clients',
        id: writerClient.id,
        depth: 0,
        overrideAccess: true,
      })) as Client

    /**
     * A forged snapshot of what the VerifyEmbeds job is the only writer of.
     * Typed, not cast, so it stays the shape the job writes.
     */
    const FORGED_PAGE_KEY = 'https://atlas-self-update.example/map'
    const FORGED_PAGES: ClientMapPages = {
      [FORGED_PAGE_KEY]: {
        ...EMPTY_PAGE_RECORD,
        verified: {
          domain: 'atlas-self-update.example',
          mount: '/map',
          widgetVersion: 1,
          at: '2026-09-22T00:00:00.000Z',
        },
      },
    }

    it('refuses the whole update, not one field at a time', async () => {
      // `label` carries no field lock and holds nothing sensitive, so it is the
      // field per-field locks would have left open. `updatedAt` is what says
      // nothing at all landed, including a field nobody thought to enumerate.
      const before = await readWriter()
      const { status } = await patchSelf({ label: 'RENAMED BY ITS OWN KEY' })

      const after = await readWriter()
      expect(after.label).toBe('Self Update Probe')
      expect(after.updatedAt).toBe(before.updatedAt)
      expect(status).toBe(403)
    })

    it('refuses it new roles', async () => {
      // The escalation ceiling: each added role carries implicit project read
      // plus `user-submissions: ['create']`.
      await patchSelf({
        roles: ['sahaj-atlas-client', 'wemeditate-web-client', 'wemeditate-app-client'],
      })

      expect((await readWriter()).roles).toEqual(['sahaj-atlas-client'])
    })

    it('refuses it an emptied or moved domain', async () => {
      // No domain allows every origin, and the same column is the host check on
      // `POST /api/clients/report`.
      await patchSelf({ site: { domain: null } })
      expect((await readWriter()).site?.domain).toBe('atlas-self-update.example')

      await patchSelf({ site: { domain: 'attacker.example', page: '/classes' } })
      expect((await readWriter()).site?.domain).toBe('atlas-self-update.example')
    })

    it('refuses it a region', async () => {
      await patchSelf({ region: unownedRegion })

      expect((await readWriter()).region ?? null).toBeNull()
    })

    it('refuses it zeroed usage counters', async () => {
      // Zeroing these suppresses the abuse report operators are sent.
      await patchSelf({
        usage: { highUsageDays: 0, totalRequests: 0, firstRequestAt: null },
      })

      const after = await readWriter()
      expect(after.usage?.highUsageDays).toBe(9)
      expect(after.usage?.totalRequests).toBe(4242)
      expect(new Date(after.usage!.firstRequestAt!).toISOString()).toBe(WRITER_FIRST_REQUEST_AT)
    })

    it('refuses it canonical ownership of an unowned region', async () => {
      // Region, ownership and a forged snapshot in one PATCH: one grant covered
      // all three, and no incumbent means the uniqueness hook would have
      // accepted the claim.
      await patchSelf({
        region: unownedRegion,
        canonical: { owned: true, pages: FORGED_PAGES },
      })

      const after = await readWriter()
      expect(after.canonical?.owned).toBeFalsy()
      expect(after.canonical?.pages ?? null).toBeNull()

      // The published consequence, not just the column: no owner resolves for
      // the region, so nothing points the public at the forged host.
      const owners = await getRegionOwners(bareReq())
      expect(owners.get(unownedRegion)).toBeUndefined()
    })

    it('still records an embed report', async () => {
      // The one write a client legitimately causes on its own row. It goes round
      // Payload through the pg pool, so narrowing the bypass cannot reach it —
      // asserted rather than argued.
      const { status, body } = await rest('/api/clients/report', {
        method: 'POST',
        apiKey: WRITER_API_KEY,
        json: {
          origin: 'https://atlas-self-update.example',
          pathname: '/classes',
          mode: 'iframe',
          topLevel: false,
          urlWritable: true,
          paramPersisted: true,
          routing: 'query',
        },
      })

      expect(status).toBe(200)
      expect(body).toMatchObject({ ok: true, updated: true })
      expect(Object.keys((await readWriter()).embedMetadata ?? {})).toContain(
        'https://atlas-self-update.example/classes',
      )
    })

    it('leaves an admin writing every one of those fields but the claim', async () => {
      // The counterpart that keeps the refusals honest: the same claim, on an
      // equally unclaimed region, lands and resolves an owner. Without it every
      // `toBeUndefined` above would pass against a claim path that never worked.
      const updated = (await payload.update({
        collection: 'clients',
        id: managedClient.id,
        data: {
          roles: ['sahaj-atlas-client', 'wemeditate-web-client'],
          // The verified page's own address, or the region would own nothing.
          site: { domain: 'atlas-self-update.example', page: '/map' },
          region: managedRegion,
          usage: { highUsageDays: 0 },
          canonical: { owned: true, pages: FORGED_PAGES },
        },
        overrideAccess: false,
        req: managerReq(adminManager),
      })) as Client

      expect(updated.roles).toEqual(['sahaj-atlas-client', 'wemeditate-web-client'])
      expect(updated.site?.domain).toBe('atlas-self-update.example')
      expect(updated.usage?.highUsageDays).toBe(0)
      // The claim and Move links here write this one, and no form does, an admin's included.
      expect(updated.canonical?.owned).toBe(false)

      await payload.update({
        collection: 'clients',
        id: managedClient.id,
        data: { canonical: { owned: true } },
        overrideAccess: true,
      })
      const owners = await getRegionOwners(bareReq())
      expect(owners.get(managedRegion)?.clientId).toBe(managedClient.id)
    })

    it('leaves a non-admin manager editing their own managers row', async () => {
      // The half of self-access that stays, with `type` still stripped by its
      // own admin-only field lock.
      const updated = (await payload.update({
        collection: 'managers',
        id: outsideManager.id,
        data: { name: 'Outside Manager, Renamed', type: 'admin' },
        overrideAccess: false,
        req: managerReq(outsideManager),
      })) as Manager

      expect(updated.name).toBe('Outside Manager, Renamed')
      expect(updated.type).toBe('manager')
    })
  })

  /**
   * The Install guide's two `ui` fields render on the document route **and** on
   * every `form-state` request, which names its own `id` (#1126).
   * `buildFormState` checks `canAccessAdmin` and no document access, so the
   * loader's own gated read is the whole of what stands between one service's
   * manager and another service's stored row.
   *
   * ⚠ The fixture is an **atlas** service carrying a stored site, because both
   * components return early for a service without one — a probe against a bare
   * row would answer `null` with the hole wide open.
   */
  describe('the Install guide loader', () => {
    let installClient: Client

    beforeAll(async () => {
      installClient = await testData.createClient(payload, listedManager.id, {
        label: 'Install Guide Probe',
        roles: ['sahaj-atlas-client'],
        site: { domain: 'install-probe.example', page: '/classes' },
      })
    })

    it('hands a listed manager their own service', async () => {
      const record = await loadInstallRecord(managerReq(listedManager), installClient.id)

      // The disclosure itself, so the refusals below cannot pass by answering
      // `null` to everyone.
      expect(record?.client.site?.domain).toBe('install-probe.example')
      expect(record?.atlas).toBe(true)
      expect(record?.milestones.length).toBeGreaterThan(0)
    })

    it('hands an admin any service', async () => {
      const record = await loadInstallRecord(managerReq(adminManager), installClient.id)

      expect(record?.client.site?.domain).toBe('install-probe.example')
    })

    it('answers null for a manager the service does not list', async () => {
      expect(await loadInstallRecord(managerReq(outsideManager), installClient.id)).toBeNull()
    })

    it('answers null for an API client naming another service', async () => {
      expect(await loadInstallRecord(atlasReq(), installClient.id)).toBeNull()
    })

    it('answers null for a row that does not exist', async () => {
      expect(await loadInstallRecord(managerReq(adminManager), 99_999_999)).toBeNull()
    })

    /**
     * The holder is named twice over, and the two names are for different readers: `region.heldBy`
     * crosses to the browser with every listed manager's Install tab, while `holder` stays on the
     * record for the admin-only Config tab. A holder row folded into `region` would ship the
     * internal name an admin gave the other website.
     */
    it('names the holder publicly in the standing and internally beside it', async () => {
      const region = await testData.createRegionNode(payload, {
        prefix: 'clients-access',
        slug: 'heldia',
        level: 'country',
      })
      await testData.createClient(payload, adminManager.id, {
        label: 'HOLDER INTERNAL NAME',
        title: 'Holder Public Title',
        roles: ['sahaj-atlas-client'],
        region,
        canonical: { owned: true },
        site: { domain: 'holder.example', page: '/classes' },
      })
      const probe = await testData.createClient(payload, listedManager.id, {
        label: 'Held Region Probe',
        roles: ['sahaj-atlas-client'],
        region,
        site: { domain: 'held-probe.example', page: '/classes' },
      })

      const record = await loadInstallRecord(managerReq(adminManager), probe.id)

      expect(record?.region.heldBy).toBe('holder.example')
      expect(record?.holder?.label).toBe('HOLDER INTERNAL NAME')
    })
  })

  describe('authentication', () => {
    it('still authorises an ordinary read for a key holder', async () => {
      // Not `/clients/me`, which the field-lock cases already drive. A project
      // collection proves the key both authenticates and still carries its
      // role's grants, which is what the field lock could have broken had auth
      // read `apiKey` rather than the `apiKeyIndex` hash.
      const { status, body } = await restGet('/api/regions?depth=0&select[id]=true&limit=1')

      expect(status).toBe(200)
      expect(body).toHaveProperty('docs')
    })
  })
})
