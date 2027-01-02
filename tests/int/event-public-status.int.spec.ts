import type { Payload, Where } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { applyVerification } from '@/collections/Events/lifecycle/verify'
import { updateEventWithoutPublishing } from '@/lib/events/updateEventWithoutPublishing'
import { EVENT_MACHINE } from '@/lib/eventVerification/machine'
import { withActor } from '@/lib/stateMachine/actor'
import type { Event, Manager, Region } from '@/payload-types'

import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

/** `publicStatus` through the writes that decide it, read as the admin's lists read it. */
describe('event public status', () => {
  let payload: Payload
  let cleanup: () => Promise<void>
  let manager: Manager
  let region: Region

  beforeAll(async () => {
    const env = await createTestEnvironment()
    payload = env.payload
    cleanup = env.cleanup
    manager = await testData.createManager(payload)
    region = await testData.createRegion(payload)
  })

  afterAll(async () => {
    await cleanup()
  })

  const create = (overrides: Partial<Event> = {}) =>
    testData.createEvent(payload, {
      manager: manager.id,
      region: region.id,
      _status: 'published',
      ...overrides,
    } as never)

  /** The newest version, trash included: what a list row shows. */
  const listed = async (id: number) => {
    const { docs } = await payload.find({
      collection: 'events',
      where: { id: { equals: id } },
      draft: true,
      trash: true,
      depth: 0,
    })
    return docs[0]!.publicStatus
  }

  const update = (id: number, data: Partial<Event>, draft = false) =>
    payload.update({ collection: 'events', id, data: data as never, draft, trash: true })

  const bookkeep = (id: number, by: 'community' | 'job:expireEvents', data: Partial<Event>) =>
    updateEventWithoutPublishing({
      payload,
      id,
      data: data as never,
      context: withActor(undefined, EVENT_MACHINE, by),
    })

  it('follows publishing and unpublishing', async () => {
    const event = await create()
    expect(await listed(event.id)).toBe('public')

    await update(event.id, { _status: 'draft' })
    expect(await listed(event.id)).toBe('draft')

    await update(event.id, { _status: 'published' })
    expect(await listed(event.id)).toBe('public')
  })

  it('opens a class created as a draft as a draft', async () => {
    const event = await create({ _status: 'draft' })
    expect(await listed(event.id)).toBe('draft')

    await update(event.id, { title: 'Edited' }, true)
    expect(await listed(event.id)).toBe('draft')
  })

  it('stays public under a draft saved over a public class, until it is unpublished', async () => {
    const event = await create()
    await update(event.id, { title: 'Saved, not published' }, true)
    expect(await listed(event.id)).toBe('public')
    expect((await payload.findByID({ collection: 'events', id: event.id }))._status).toBe(
      'published',
    )

    await update(event.id, { title: 'Saved again' }, true)
    expect(await listed(event.id)).toBe('public')

    await update(event.id, { _status: 'draft' })
    expect(await listed(event.id)).toBe('draft')
  })

  it('stays public when an old version is restored as a draft', async () => {
    const event = await create()
    await update(event.id, { title: 'Second' })
    const { docs } = await payload.findVersions({
      collection: 'events',
      where: { parent: { equals: event.id } },
      sort: 'createdAt',
      limit: 1,
    })
    await payload.restoreVersion({ collection: 'events', id: docs[0]!.id, draft: true })
    expect(await listed(event.id)).toBe('public')
  })

  it('names why the nightly job took a class down, and returns on a verify', async () => {
    const event = await create({ verificationStage: 'verified' })
    for (const verificationStage of ['reminded', 'escalated', 'urgent'] as const) {
      await bookkeep(event.id, 'job:expireEvents', { verificationStage })
      expect(await listed(event.id)).toBe('public')
    }
    await bookkeep(event.id, 'job:expireEvents', { verificationStage: 'expired', _status: 'draft' })
    expect(await listed(event.id)).toBe('expired')

    await applyVerification({ payload, eventId: event.id, method: 'verify-action', by: null })
    expect(await listed(event.id)).toBe('public')
  })

  it('says finished while the page is still published', async () => {
    const event = await create()
    await bookkeep(event.id, 'job:expireEvents', { verificationStage: 'finished' })
    expect(await listed(event.id)).toBe('finished')
  })

  it('is denied by a vote and public again on adoption', async () => {
    const event = await create({ manager: null, verificationStage: 'unverified' })
    expect(await listed(event.id)).toBe('public')

    await bookkeep(event.id, 'community', { verificationStage: 'denied', _status: 'draft' })
    expect(await listed(event.id)).toBe('denied')

    await update(event.id, { manager: manager.id })
    expect(await listed(event.id)).toBe('public')
  })

  it('reads trashed in the trash and recovers on a restore', async () => {
    const event = await create()
    await update(event.id, { deletedAt: new Date().toISOString() })
    expect(await listed(event.id)).toBe('trashed')

    await update(event.id, { deletedAt: null })
    expect(await listed(event.id)).toBe('public')
  })

  // Payload clears a restored version's `deletedAt` only after the whole `beforeChange`
  // chain has run, so without `clearRestoredDeletedAt` both stamps read the trashed
  // version's column and brand a live row (payload 3.97.0).
  it('stamps a restored version against the live row, not the trash it was captured in', async () => {
    const event = await create()
    const live = await payload.findByID({ collection: 'events', id: event.id, depth: 0 })
    expect(live.qualityOpenCount).toBeGreaterThan(0)

    await update(event.id, { deletedAt: new Date().toISOString() })
    await update(event.id, { deletedAt: null })
    const { docs } = await payload.findVersions({
      collection: 'events',
      where: { parent: { equals: event.id } },
      depth: 0,
      trash: true,
    })
    const whileTrashed = docs.find((v) => v.version.deletedAt)
    expect(whileTrashed).toBeDefined()

    await payload.restoreVersion({ collection: 'events', id: whileTrashed!.id })

    const restored = await payload.findByID({ collection: 'events', id: event.id, depth: 0 })
    expect(restored.publicStatus).toBe('public')
    expect(restored.qualityOpenCount).toBe(live.qualityOpenCount)
    expect(await listed(event.id)).toBe('public')
  })

  it('ignores a value a caller sends', async () => {
    const event = await create({ _status: 'draft', publicStatus: 'public' })
    expect(await listed(event.id)).toBe('draft')
  })

  it('filters and sorts the list, in the order the statuses are declared', async () => {
    const place = await testData.createRegion(payload)
    const draft = await create({ region: place.id, _status: 'draft' })
    const edited = await create({ region: place.id })
    await update(edited.id, { title: 'Saved, not published' }, true)
    const finished = await create({ region: place.id })
    await bookkeep(finished.id, 'job:expireEvents', { verificationStage: 'finished' })

    const list = async (where: Where, sort?: string) => {
      const { docs } = await payload.find({
        collection: 'events',
        where: { and: [{ region: { equals: place.id } }, where] },
        draft: true,
        sort,
        depth: 0,
      })
      return docs.map((doc) => doc.id)
    }
    expect(await list({ publicStatus: { equals: 'public' } })).toEqual([edited.id])
    expect(await list({}, 'publicStatus')).toEqual([edited.id, draft.id, finished.id])
    expect(await list({}, '-publicStatus')).toEqual([finished.id, draft.id, edited.id])
  })
})
