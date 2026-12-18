import type { PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import {
  rememberListing,
  rememberListingOnDelete,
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
  region,
  deletedAt: null,
  ...extra,
})
const draft = (region: number) => listed(region, { _status: 'draft' })

/**
 * One update, as Payload runs it: the remembered start, then the saved document. `named` is what
 * the write sends, and `doc` what its response holds, which a caller's `select` may narrow. Payload
 * fills what a write does not name from the stored document before a hook runs.
 */
const update = async (
  req: PayloadRequest,
  originalDoc: Record<string, unknown>,
  named: Record<string, unknown>,
  doc: Record<string, unknown> = { id: 7 },
) => {
  const data = {
    _status: originalDoc._status,
    region: originalDoc.region,
    deletedAt: originalDoc.deletedAt,
    ...named,
  }
  await rememberListing({ data, operation: 'update', originalDoc, req } as never)
  await stampRegionsOnListing({ data, doc, operation: 'update', req } as never)
}

/** A delete, as Payload runs it: the remembered start, then the document it removed. */
const remove = async (
  req: PayloadRequest,
  doc: Record<string, unknown>,
  narrowed: Record<string, unknown> = doc,
) => {
  await rememberListingOnDelete({ id: doc.id, req } as never)
  await stampRegionsOnDelete({ doc: narrowed, req } as never)
}

const stamped = (updateMany: ReturnType<typeof vi.fn>) =>
  updateMany.mock.calls.map(([args]) => args.where.id.in)

// A one-off class long past, and a weekly one with no end: what the map's not-finished test reads.
const OVER = { firstDate: '2020-01-01T10:00:00.000Z', firstDate_tz: 'UTC' }
const ONGOING = { ...OVER, recurrenceType: 'WEEKLY', interval: 1, weekdays: ['WE'] }

describe('stampRegions hooks', () => {
  it('reads and writes nothing for a published class whose write keeps its list', async () => {
    const { req, find, findByID, updateMany } = request()
    await update(req, listed(3), { qualityOpenCount: 2 })
    await update(req, listed(3), { _status: 'published', region: 3 })
    expect(find).not.toHaveBeenCalled()
    expect(findByID).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('asks the row about a write to a class that is not published, and stamps nothing', async () => {
    const { req, findByID, updateMany } = request(draft(3))
    await update(req, draft(3), { qualityOpenCount: 2 })
    expect(findByID).toHaveBeenCalledTimes(2)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('reads and writes nothing for a new draft', async () => {
    const { req, find, findByID, updateMany } = request()
    await stampRegionsOnListing({
      data: { _status: 'draft', region: 3 },
      doc: draft(3),
      operation: 'create',
      req,
    } as never)
    expect(find).not.toHaveBeenCalled()
    expect(findByID).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('stamps the region a published class is created in, and nothing else', async () => {
    const { req, findByID, updateMany } = request()
    await stampRegionsOnListing({
      data: { _status: 'published', region: 3 },
      doc: { id: 7 },
      operation: 'create',
      req,
    } as never)
    expect(findByID).not.toHaveBeenCalled()
    expect(stamped(updateMany)).toEqual([[3]])
  })

  it('stamps both regions when a class moves, and neither when it moves while unlisted', async () => {
    const moved = request(listed(4))
    await update(moved.req, listed(3), { region: 4 })
    expect(stamped(moved.updateMany)).toEqual([[3, 4]])

    const unlisted = request(draft(4))
    await update(unlisted.req, draft(3), { region: 4 })
    expect(unlisted.updateMany).not.toHaveBeenCalled()
  })

  it('stamps the region of a class that is unpublished, trashed or restored', async () => {
    const unpublished = request(draft(3))
    await update(unpublished.req, listed(3), { _status: 'draft' })
    expect(stamped(unpublished.updateMany)).toEqual([[3]])

    const gone = '2026-12-18T00:00:00.000Z'
    const trashed = request(listed(3, { deletedAt: gone }))
    await update(trashed.req, listed(3), { deletedAt: gone })
    expect(stamped(trashed.updateMany)).toEqual([[3]])

    const restored = request(listed(3))
    await update(restored.req, listed(3, { deletedAt: gone }), { deletedAt: null })
    expect(stamped(restored.updateMany)).toEqual([[3]])
  })

  it('asks the published row about a draft save, which leaves the list as it was', async () => {
    const { req, findByID, updateMany } = request(listed(3))
    await update(req, listed(3), { _status: 'draft' })
    expect(findByID).toHaveBeenCalledTimes(1)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('judges a pending draft’s publish by the published row, not the draft', async () => {
    // The draft moved the class to 4; the published row, which visitors see, has it in 3.
    const { req, findByID, updateMany } = request()
    findByID.mockResolvedValueOnce(listed(3)).mockResolvedValueOnce(listed(4))
    await update(req, draft(4), { _status: 'published' })
    expect(findByID).toHaveBeenCalledTimes(2)
    expect(stamped(updateMany)).toEqual([[3, 4]])
  })

  it('does not take a listing from a response a caller’s select narrowed', async () => {
    // `doc` is `{ id }` here, as for `?select[id]=true`: only the input and the row are asked.
    const gone = '2026-12-18T00:00:00.000Z'
    const restored = request(listed(3))
    await update(restored.req, listed(3, { deletedAt: gone }), { deletedAt: null }, { id: 7 })
    expect(stamped(restored.updateMany)).toEqual([[3]])

    const deleted = request(listed(3))
    await remove(deleted.req, listed(3), { id: 7 })
    expect(stamped(deleted.updateMany)).toEqual([[3]])
  })

  it('forgets a write once it is done, so a job sharing the request starts from the database', async () => {
    const { req, updateMany } = request(listed(4))
    await update(req, listed(3), { region: 4 })
    await update(req, listed(4), { region: 4 })
    expect(updateMany).toHaveBeenCalledTimes(1)
  })

  it('stamps the region of a listed class deleted for good, and not an unlisted one', async () => {
    const listedClass = request(listed(3))
    await remove(listedClass.req, listed(3))
    expect(stamped(listedClass.updateMany)).toEqual([[3]])

    const unlistedClass = request(draft(3))
    await remove(unlistedClass.req, draft(3))
    expect(unlistedClass.updateMany).not.toHaveBeenCalled()
  })

  it('stamps the region alone when its tree cannot be read, and leaves the save standing', async () => {
    const { req, find, updateMany } = request()
    find.mockRejectedValue(new Error('boom'))
    await stampRegionsOnListing({
      data: { _status: 'published', region: 3 },
      doc: { id: 7 },
      operation: 'create',
      req,
    } as never)
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [3] } }, sort: 'id' }),
    )
  })

  it('stamps nothing for a fixture load', async () => {
    const { req, find, findByID, updateMany } = request(listed(3))
    req.context.fixture = true
    await update(req, draft(3), { _status: 'published' })
    await stampRegionsOnListing({
      data: { _status: 'published', region: 3 },
      doc: { id: 7 },
      operation: 'create',
      req,
    } as never)
    await remove(req, listed(3))
    expect(find).not.toHaveBeenCalled()
    expect(findByID).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('stamps nothing for trashing a class that had already finished, as it was off the list', async () => {
    const gone = '2026-12-18T00:00:00.000Z'
    const finished = listed(3, { schedule: OVER })
    const { req, updateMany } = request(listed(3, { schedule: OVER, deletedAt: gone }))
    await update(req, finished, { deletedAt: gone })
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('stamps the old listing when an edit finishes a listed class', async () => {
    const { req, updateMany } = request(listed(3, { schedule: OVER }))
    await update(req, listed(3, { schedule: ONGOING }), { schedule: OVER })
    expect(stamped(updateMany)).toEqual([[3]])
  })

  it('stamps the old and the new parent when a region moves, and nothing for a save that does not', async () => {
    const moved = request()
    await stampParentsOnMove({
      data: { parent: 5 },
      operation: 'update',
      originalDoc: { id: 9, parent: 3 },
      req: moved.req,
    } as never)
    expect(stamped(moved.updateMany)).toEqual([[3, 5]])

    const kept = request()
    await stampParentsOnMove({
      data: { parent: 3, name: 'Renamed' },
      operation: 'update',
      originalDoc: { id: 9, parent: 3 },
      req: kept.req,
    } as never)
    await stampParentsOnMove({
      data: { name: 'Renamed' },
      operation: 'update',
      originalDoc: { id: 9, parent: 3 },
      req: kept.req,
    } as never)
    expect(kept.updateMany).not.toHaveBeenCalled()
  })
})
