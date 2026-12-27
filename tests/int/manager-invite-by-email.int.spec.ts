import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { DEACTIVATED_MESSAGE, inviteByEmail } from '@/collections/Managers/endpoints/inviteByEmail'

import { createData, testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

type Caller = Awaited<ReturnType<typeof testData.authUser>> | null

async function invite(payload: Payload, body: unknown, user: Caller) {
  const req = {
    payload,
    user,
    locale: 'en',
    headers: new Headers({ 'content-type': 'application/json' }),
    context: {},
    json: async () => body,
  } as unknown as PayloadRequest
  const response = (await inviteByEmail.handler(req)) as Response
  return {
    status: response.status,
    body: (await response.json()) as {
      status?: string
      id?: number
      errors?: { message?: string }[]
    },
  }
}

const unique = (local: string) =>
  `${local}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.org`

describe('POST /api/managers/invite-by-email', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let regionManager: Caller
  let ownedRegion: number

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup

    const listed = await testData.createManager(payload, { name: 'Inviter', roles: {} })
    ownedRegion = (
      await payload.create({
        collection: 'regions',
        data: createData<'regions'>({
          level: 'country',
          label: 'Invitia',
          mapboxId: 'place.invitia',
          managers: [listed.id],
        }),
        depth: 0,
        overrideAccess: true,
      })
    ).id
    regionManager = await testData.authUser(payload, listed)
  })

  afterAll(async () => {
    await cleanup()
  })

  it('asks for a name when nobody uses the address, and creates nothing', async () => {
    const email = unique('nobody')
    const res = await invite(payload, { email }, regionManager)

    expect(res).toEqual({ status: 200, body: { status: 'needs-name' } })
    const { totalDocs } = await payload.count({
      collection: 'managers',
      where: { email: { equals: email } },
    })
    expect(totalDocs).toBe(0)
  })

  it('opens an account that grants nothing until a Save names it', async () => {
    const email = unique('Newcomer')
    const res = await invite(
      payload,
      { email: email.toUpperCase(), name: '  New Comer ' },
      regionManager,
    )

    expect(res.status).toBe(201)
    expect(res.body.status).toBe('created')
    const created = await testData.authUser(payload, { id: res.body.id! })
    expect(created).toMatchObject({
      email: email.toLowerCase(),
      name: 'New Comer',
      type: 'manager',
    })
    // Unverified until a sign-in link is followed; a fresh row stores `null`.
    expect(created._verified).toBeFalsy()
    expect(created.roles ?? []).toEqual([])
    expect(created.pendingInvitation ?? null).toBeNull()
  })

  it('hands back an existing account by its address, whatever its case', async () => {
    const existing = await testData.createManager(payload, { name: 'Already Here', roles: {} })
    const res = await invite(payload, { email: ` ${existing.email.toUpperCase()} ` }, regionManager)

    expect(res).toEqual({
      status: 200,
      body: { status: 'existing', id: existing.id, name: 'Already Here' },
    })
  })

  it('refuses a deactivated account, saying an admin deactivated it', async () => {
    const deactivated = await testData.createManager(payload, { name: 'Gone', type: 'inactive' })
    const res = await invite(
      payload,
      { email: deactivated.email, name: 'Gone Again' },
      regionManager,
    )

    expect(res.status).toBe(409)
    expect(res.body.errors?.[0]?.message).toBe(DEACTIVATED_MESSAGE)
  })

  it('refuses a manager who owns no region, and an event assignee', async () => {
    const bare = await testData.createManager(payload, { name: 'No Region', roles: {} })
    const assignee = await testData.createManager(payload, { name: 'Assignee', roles: {} })
    await payload.create({
      collection: 'events',
      draft: true,
      data: createData<'events'>({
        eventType: 'offline',
        region: ownedRegion,
        manager: assignee.id,
      }),
      depth: 0,
      overrideAccess: true,
    })

    for (const caller of [bare, assignee]) {
      const res = await invite(
        payload,
        { email: unique('blocked'), name: 'Blocked' },
        await testData.authUser(payload, caller),
      )
      expect(res.status).toBe(403)
    }
  })

  it('refuses an anonymous caller and an inactive manager', async () => {
    expect((await invite(payload, { email: unique('anon') }, null)).status).toBe(403)
    const inactive = await testData.createManager(payload, { name: 'Off', type: 'inactive' })
    const res = await invite(
      payload,
      { email: unique('off') },
      await testData.authUser(payload, inactive),
    )
    expect(res.status).toBe(403)
  })

  it('lets an admin invite without owning a region', async () => {
    const admin = await testData.createManager(payload, { name: 'Admin', type: 'admin' })
    const res = await invite(
      payload,
      { email: unique('by-admin'), name: 'By Admin' },
      await testData.authUser(payload, admin),
    )
    expect(res.status).toBe(201)
  })

  it('answers a refused address with the validator’s own reason', async () => {
    const res = await invite(payload, { email: 'not-an-address', name: 'Nobody' }, regionManager)
    expect(res.status).toBe(400)
    expect(res.body.errors?.[0]?.message).toBeTruthy()
  })

  it('queues the invitation on the Save that names the new account', async () => {
    const res = await invite(payload, { email: unique('sub'), name: 'Sub Manager' }, regionManager)
    const city = await payload.create({
      collection: 'regions',
      data: createData<'regions'>({
        level: 'city',
        label: 'Invitia City',
        mapboxId: 'place.invitia-city',
        parent: ownedRegion,
      }),
      depth: 0,
      overrideAccess: true,
    })

    await payload.update({
      collection: 'regions',
      id: city.id,
      data: { managers: [res.body.id!] },
      user: regionManager,
      overrideAccess: false,
    })

    const invited = await testData.authUser(payload, { id: res.body.id! })
    expect(invited.pendingInvitation).not.toBeNull()
  })
})
