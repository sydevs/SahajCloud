import type { PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import {
  rememberListing,
  stampRegionsOnDelete,
  stampRegionsOnListing,
} from '@/collections/Events/hooks/stampRegions'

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

/** One update, as Payload runs it: the remembered start, then the saved document. */
const update = async (
  req: PayloadRequest,
  originalDoc: Record<string, unknown>,
  doc: Record<string, unknown>,
) => {
  await rememberListing({ data: {}, operation: 'update', originalDoc, req } as never)
  await stampRegionsOnListing({ doc, operation: 'update', req } as never)
}

const stamped = (updateMany: ReturnType<typeof vi.fn>) =>
  updateMany.mock.calls.map(([args]) => args.where.id.in)

describe('stampRegions hooks', () => {
  it('reads and writes nothing for a write that leaves the listing alone', async () => {
    const { req, find, findByID, updateMany } = request()
    await update(req, listed(3), listed(3))
    expect(find).not.toHaveBeenCalled()
    expect(findByID).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('reads and writes nothing for a new draft', async () => {
    const { req, find, findByID, updateMany } = request()
    await stampRegionsOnListing({ doc: draft(3), operation: 'create', req } as never)
    expect(find).not.toHaveBeenCalled()
    expect(findByID).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('stamps the region a published class is created in, and nothing else', async () => {
    const { req, updateMany } = request()
    await stampRegionsOnListing({ doc: listed(3), operation: 'create', req } as never)
    expect(stamped(updateMany)).toEqual([[3]])
  })

  it('stamps both regions when a class moves, and neither when it moves while unlisted', async () => {
    const moved = request()
    await update(moved.req, listed(3), listed(4))
    expect(stamped(moved.updateMany)).toEqual([[3, 4]])

    const unlisted = request({ _status: 'draft', region: 3 })
    await update(unlisted.req, draft(3), draft(4))
    expect(unlisted.updateMany).not.toHaveBeenCalled()
  })

  it('stamps the region of a class that is unpublished, trashed or restored', async () => {
    const unpublished = request({ _status: 'draft', region: 3, deletedAt: null })
    await update(unpublished.req, listed(3), draft(3))
    expect(stamped(unpublished.updateMany)).toEqual([[3]])

    const trashed = request()
    await update(trashed.req, listed(3), listed(3, { deletedAt: '2026-12-18T00:00:00.000Z' }))
    expect(stamped(trashed.updateMany)).toEqual([[3]])

    const restored = request()
    await update(restored.req, listed(3, { deletedAt: '2026-12-18T00:00:00.000Z' }), listed(3))
    expect(stamped(restored.updateMany)).toEqual([[3]])
  })

  it('asks the published row about a draft save, which leaves the list as it was', async () => {
    const { req, findByID, updateMany } = request({ _status: 'published', region: 3 })
    await update(req, listed(3), draft(3))
    expect(findByID).toHaveBeenCalledTimes(1)
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('judges a pending draft’s publish by the published row, not the draft', async () => {
    // The draft moved the class to 4; the published row, which visitors see, has it in 3.
    const { req, findByID, updateMany } = request({ _status: 'published', region: 3 })
    await update(req, draft(4), listed(4))
    expect(findByID).toHaveBeenCalledTimes(1)
    expect(stamped(updateMany)).toEqual([[3, 4]])
  })

  it('forgets a write once it is done, so a job sharing the request starts from the database', async () => {
    const { req, updateMany } = request()
    await update(req, listed(3), listed(4))
    await update(req, listed(4), listed(4))
    expect(updateMany).toHaveBeenCalledTimes(1)
  })

  it('stamps the region of a listed class deleted for good, and not an unlisted one', async () => {
    const listedClass = request()
    await stampRegionsOnDelete({ doc: listed(3), req: listedClass.req } as never)
    expect(stamped(listedClass.updateMany)).toEqual([[3]])

    const unlistedClass = request()
    await stampRegionsOnDelete({ doc: draft(3), req: unlistedClass.req } as never)
    expect(unlistedClass.updateMany).not.toHaveBeenCalled()
  })

  it('stamps the region alone when its tree cannot be read, and leaves the save standing', async () => {
    const { req, find, updateMany } = request()
    find.mockRejectedValue(new Error('boom'))
    await stampRegionsOnListing({ doc: listed(3), operation: 'create', req } as never)
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [3] } }, sort: 'id' }),
    )
  })

  it('stamps nothing for a fixture load', async () => {
    const { req, find, findByID, updateMany } = request()
    req.context.fixture = true
    await update(req, draft(3), listed(3))
    await stampRegionsOnListing({ doc: listed(3), operation: 'create', req } as never)
    expect(find).not.toHaveBeenCalled()
    expect(findByID).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })
})
