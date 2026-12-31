import type { PayloadRequest } from 'payload'

import { describe, expect, it, vi } from 'vitest'

import {
  stampRegionsOnDelete,
  stampRegionsOnListing,
} from '@/collections/Events/hooks/stampRegions'
import { stampMovedRegion } from '@/collections/Regions/hooks/stampMovedRegion'

/**
 * Writes that change no region's list date nothing and never load the region tree (#1427). Which
 * regions a real change dates is `tests/int/atlas-sitemap.int.spec.ts`.
 */
const request = (stored?: object) => {
  const find = vi.fn()
  const updateMany = vi.fn()
  const findByID = vi.fn().mockResolvedValue(stored)
  const req = { context: {}, payload: { find, findByID, db: { updateMany } } }
  return { req: req as unknown as PayloadRequest, find, updateMany }
}

const listed = { id: 7, publicStatus: 'public', region: 3 }
const unlisted = { ...listed, publicStatus: 'draft' }

describe('region stamps', () => {
  it.each<[string, (req: PayloadRequest) => unknown]>([
    [
      'a listed class that stays on its list',
      (req) =>
        stampRegionsOnListing({ data: listed, doc: listed, previousDoc: listed, req } as never),
    ],
    [
      'an unlisted class that moves',
      (req) =>
        stampRegionsOnListing({
          data: { ...unlisted, region: 4 },
          doc: unlisted,
          previousDoc: unlisted,
          req,
        } as never),
    ],
    [
      // `restoreVersion` narrows `data`.
      'a save whose `data` names neither field',
      (req) =>
        stampRegionsOnListing({
          data: { id: 7 },
          doc: { id: 7 },
          previousDoc: listed,
          req,
        } as never),
    ],
    ['an unlisted class deleted for good', (req) => stampRegionsOnDelete({ id: 7, req } as never)],
    [
      'a region that is created',
      (req) =>
        stampMovedRegion({
          data: { parent: 3 },
          doc: { id: 9 },
          operation: 'create',
          previousDoc: {},
          req,
        } as never),
    ],
  ])('dates nothing for %s', async (_name, write) => {
    const { req, find, updateMany } = request(unlisted)
    await write(req)
    expect(find).not.toHaveBeenCalled()
    expect(updateMany).not.toHaveBeenCalled()
  })
})
