import type { PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import {
  rememberListing,
  stampRegionsOnDelete,
  stampRegionsOnListing,
} from '@/collections/Events/hooks/stampRegions'
import { stampParentsOnMove } from '@/collections/Regions/hooks/stampParentsOnMove'

/**
 * Which regions a class's write stamps (#1427): the one it left and the one it joined, only when
 * what its list shows changes, and nothing is read or written for a write that cannot.
 */
const request = (stored?: Record<string, unknown>) => {
  const find = vi.fn().mockResolvedValue({ docs: [] })
  const findByID = vi.fn().mockResolvedValue(stored)
  const updateMany = vi.fn()
  const req = {
    context: {},
    payload: { find, findByID, db: { updateMany }, logger: { warn: vi.fn() } },
  } as unknown as PayloadRequest
  return { req, find, findByID, updateMany }
}

const listed = (region: number, extra: Record<string, unknown> = {}) => ({
  id: 7,
  _status: 'published',
  publicStatus: 'public',
  region,
  ...extra,
})
const unlisted = (region: number) => listed(region, { _status: 'draft', publicStatus: 'draft' })
/** A pending draft over a public class, whose live row still stands. */
const pending = (region: number) => listed(region, { _status: 'draft' })

/**
 * One update, as Payload runs it: `data` is the stored document with the write laid over it, and
 * `doc` is `{ id }`, as a caller's narrow `select` leaves it.
 */
const update = async (
  req: PayloadRequest,
  originalDoc: Record<string, unknown>,
  named: Record<string, unknown>,
) => {
  const data = { ...originalDoc, ...named }
  await rememberListing({ data, operation: 'update', originalDoc, req } as never)
  await stampRegionsOnListing({ data, doc: { id: 7 }, operation: 'update', req } as never)
}

/** One create, whose `originalDoc` Payload gives as `{}`. */
const create = async (req: PayloadRequest, data: Record<string, unknown>) => {
  await rememberListing({ data, operation: 'create', originalDoc: {}, req } as never)
  await stampRegionsOnListing({ data, doc: { id: 7 }, operation: 'create', req } as never)
}

const remove = (req: PayloadRequest) => stampRegionsOnDelete({ id: 7, req } as never)

const stamped = (updateMany: ReturnType<typeof vi.fn>) =>
  updateMany.mock.calls.map(([args]) => args.where.id.in)

describe('stampRegions hooks', () => {
  it.each([
    ['a listed class that stays on its list', listed(3), { qualityOpenCount: 2 }],
    ['an unlisted class that moves', unlisted(3), { region: 4 }],
    ['a draft saved over a public class', listed(3), { _status: 'draft', region: 4 }],
    ['a draft saved over a pending draft', pending(4), { region: 5 }],
  ])('reads and writes nothing for %s', async (_name, originalDoc, named) => {
    const { req, find, findByID, updateMany } = request()
    await update(req, originalDoc, named)
    expect(find).not.toHaveBeenCalled()
    expect(findByID).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('stamps the region a public class is created in, and nothing for a draft', async () => {
    const { req, findByID, updateMany } = request()
    await create(req, listed(3))
    await create(req, unlisted(4))
    expect(findByID).not.toHaveBeenCalled()
    expect(stamped(updateMany)).toEqual([[3]])
  })

  it('stamps both regions when a class moves', async () => {
    const { req, updateMany } = request(listed(4))
    await update(req, listed(3), { region: 4 })
    expect(stamped(updateMany)).toEqual([[3, 4]])
  })

  it('stamps the region of a class that leaves public view, or returns to it', async () => {
    for (const publicStatus of ['draft', 'trashed', 'finished']) {
      const left = request(listed(3, { publicStatus }))
      await update(left.req, listed(3), { publicStatus })
      expect(stamped(left.updateMany), publicStatus).toEqual([[3]])

      const back = request(listed(3))
      await update(back.req, listed(3, { publicStatus }), { publicStatus: 'public' })
      expect(stamped(back.updateMany), publicStatus).toEqual([[3]])
    }
  })

  it('judges a pending draft’s publish by the live row, not the draft', async () => {
    // The draft moved the class to 4; the live row, which visitors see, has it in 3.
    const { req, findByID, updateMany } = request()
    findByID.mockResolvedValueOnce(listed(3)).mockResolvedValueOnce(listed(4))
    await update(req, pending(4), { _status: 'published' })
    expect(stamped(updateMany)).toEqual([[3, 4]])
  })

  it('stamps nothing for a version restored as a draft, which leaves the live row alone', async () => {
    // Payload hands the hooks the version's own `published`, and saves a draft.
    const { req, updateMany } = request(listed(3))
    await update(req, listed(3), { region: 4 })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('forgets a refused write, so the next one on the request starts from the database', async () => {
    const { req, findByID } = request(listed(4))
    await rememberListing({
      data: listed(4),
      operation: 'update',
      originalDoc: listed(3),
      req,
    } as never)
    await update(req, listed(3), { qualityOpenCount: 2 })
    expect(findByID).not.toHaveBeenCalled()
  })

  it('stamps the region of a listed class deleted for good, and not an unlisted one', async () => {
    const listedClass = request(listed(3))
    await remove(listedClass.req)
    expect(stamped(listedClass.updateMany)).toEqual([[3]])

    const unlistedClass = request(unlisted(3))
    await remove(unlistedClass.req)
    expect(unlistedClass.updateMany).not.toHaveBeenCalled()
  })

  it('stamps the region alone when its tree cannot be read, and leaves the save standing', async () => {
    const { req, find, updateMany } = request()
    find.mockRejectedValue(new Error('boom'))
    await create(req, listed(3))
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [3] } }, sort: 'id' }),
    )
  })

  it('stamps nothing for a fixture load', async () => {
    const { req, updateMany } = request(listed(3))
    req.context.fixture = true
    await create(req, listed(3))
    await update(req, unlisted(3), { publicStatus: 'public' })
    await remove(req)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('stamps the old and the new parent when a region moves, and nothing for a save that does not', async () => {
    const moved = request()
    await stampParentsOnMove({
      data: { parent: 5 },
      operation: 'update',
      previousDoc: { id: 9, parent: 3 },
      req: moved.req,
    } as never)
    expect(stamped(moved.updateMany)).toEqual([[3, 5]])

    const kept = request()
    await stampParentsOnMove({
      data: { parent: 3, name: 'Renamed' },
      operation: 'update',
      previousDoc: { id: 9, parent: 3 },
      req: kept.req,
    } as never)
    await stampParentsOnMove({
      data: { name: 'Renamed' },
      operation: 'update',
      previousDoc: { id: 9, parent: 3 },
      req: kept.req,
    } as never)
    expect(kept.updateMany).not.toHaveBeenCalled()
  })
})
