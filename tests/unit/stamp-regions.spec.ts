import type { PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { stampRegionLeft, stampRegionOnDelete } from '@/collections/Events/hooks/stampRegions'
import { stampMovedRegion } from '@/collections/Regions/hooks/stampMovedRegion'

/**
 * Which regions a write dates beneath the hooks (#1427): the one whose list a class left, and both
 * ends of a region's move, each with its ancestors. A write that empties no list reads nothing.
 */
const request = (stored?: Record<string, unknown>) => {
  // Region 3 is in country 1. Every other id stands alone.
  const find = vi.fn().mockResolvedValue({
    docs: [
      { id: 1, breadcrumbs: [{ doc: 1 }] },
      { id: 3, breadcrumbs: [{ doc: 1 }, { doc: 3 }] },
    ],
  })
  const updateMany = vi.fn()
  const findByID = vi.fn().mockResolvedValue(stored)
  const req = { context: {}, payload: { find, findByID, db: { updateMany } } }
  return {
    req: req as unknown as PayloadRequest,
    find,
    stamped: () => updateMany.mock.calls.map(([args]) => args.where.id.in),
    updateMany,
  }
}

const listed = (region: number, extra: Record<string, unknown> = {}) => ({
  id: 7,
  publicStatus: 'public',
  region,
  ...extra,
})
const unlisted = (region: number) => listed(region, { publicStatus: 'draft' })

describe('stampRegionLeft', () => {
  /** `doc` is `{ id }`, as a caller's narrow `select` leaves it. */
  const save = (req: PayloadRequest, previousDoc: object, data: object) =>
    stampRegionLeft({ data, doc: { id: 7 }, previousDoc, req } as never)

  it.each([
    ['a listed class that stays on its list', listed(3), listed(3, { qualityOpenCount: 2 })],
    ['an unlisted class that moves', unlisted(3), unlisted(4)],
    ['a class that joins a list', unlisted(3), listed(3)],
    ['a class created on a list', {}, listed(3)],
    // `restoreVersion` narrows `data` too.
    ['a save whose `data` names neither field', listed(3), { id: 7 }],
  ])('reads and writes nothing for %s', async (_name, previousDoc, data) => {
    const { req, find, updateMany } = request()
    await save(req, previousDoc, data)
    expect(find).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it.each([
    ['moves to another region', listed(4)],
    ['is unpublished', listed(3, { publicStatus: 'draft' })],
    ['is trashed', listed(3, { publicStatus: 'trashed' })],
    ['ends', listed(3, { publicStatus: 'finished' })],
  ])('dates the region and its ancestors when a class on its list %s', async (_name, data) => {
    const { req, stamped, updateMany } = request()
    await save(req, listed(3), data)
    expect(stamped()).toEqual([[1, 3]])
    // `updatedAt` stays, or an open region form reports a newer copy.
    expect(updateMany.mock.calls[0]![0].data).toEqual({
      contentChangedAt: expect.any(String),
      updatedAt: null,
    })
  })
})

describe('stampRegionOnDelete', () => {
  it('dates the region of a listed class deleted for good, and not of an unlisted one', async () => {
    const onList = request(listed(3))
    await stampRegionOnDelete({ id: 7, req: onList.req } as never)
    expect(onList.stamped()).toEqual([[1, 3]])

    const offList = request(unlisted(3))
    await stampRegionOnDelete({ id: 7, req: offList.req } as never)
    expect(offList.updateMany).not.toHaveBeenCalled()
  })
})

describe('stampMovedRegion', () => {
  const save = (req: PayloadRequest, operation: string, from: number | null, to: number | null) =>
    stampMovedRegion({
      data: { parent: to },
      doc: { id: 9 },
      operation,
      previousDoc: operation === 'create' ? {} : { id: 9, parent: from },
      req,
    } as never)

  it('dates the region that moved, the old parent and the new one, with their ancestors', async () => {
    const { req, stamped } = request()
    await save(req, 'update', 3, 5)
    expect(stamped()).toEqual([[9, 1, 3, 5]])
  })

  it('dates nothing for a region that is created or stays where it is', async () => {
    const { req, updateMany } = request()
    await save(req, 'create', null, 3)
    await save(req, 'update', 3, 3)
    expect(updateMany).not.toHaveBeenCalled()
  })
})
