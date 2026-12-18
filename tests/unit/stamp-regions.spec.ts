import type { PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import { rememberListing, stampRegionsOnListing } from '@/collections/Events/hooks/stampRegions'

/**
 * A write that cannot change a class's listing costs no read and no write: the region tree is
 * loaded only once a region is named (#1427).
 */
const request = () => {
  const find = vi.fn()
  const findByID = vi.fn()
  const updateMany = vi.fn()
  const req = {
    context: {},
    payload: { find, findByID, db: { updateMany }, logger: { warn: vi.fn() } },
  } as unknown as PayloadRequest
  return { req, find, findByID, updateMany }
}

const published = { id: 7, _status: 'published', region: 3, deletedAt: null }

describe('stampRegions hooks', () => {
  it('reads and writes nothing for a bookkeeping write', async () => {
    const { req, find, findByID, updateMany } = request()
    const args = { data: { qualityOpenCount: 2 }, operation: 'update', originalDoc: published, req }
    await rememberListing(args as never)
    await stampRegionsOnListing({ doc: published, operation: 'update', req } as never)
    expect(find).not.toHaveBeenCalled()
    expect(findByID).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('reads and writes nothing for a new draft', async () => {
    const { req, find, findByID, updateMany } = request()
    await stampRegionsOnListing({
      doc: { ...published, _status: 'draft' },
      operation: 'create',
      req,
    } as never)
    expect(find).not.toHaveBeenCalled()
    expect(findByID).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })

  it('stamps the region alone when the tree cannot be read, and leaves the save standing', async () => {
    const { req, find, updateMany } = request()
    find.mockRejectedValue(new Error('boom'))
    await stampRegionsOnListing({ doc: published, operation: 'create', req } as never)
    expect(updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: [3] } }, sort: 'id' }),
    )
  })
})
