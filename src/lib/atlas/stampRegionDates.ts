import type { PayloadRequest } from 'payload'

import { getRegionTree } from '@/lib/atlas/regionTree'

/**
 * Date these regions' pages now, in the write's transaction (`req`). Beneath the hooks, so
 * `stampContentChange` never sees it. A fixture load records no change, so it stamps nothing.
 */
export async function stampRegions(req: PayloadRequest, ids: number[]): Promise<void> {
  if (req.context.fixture || ids.length === 0) return
  await req.payload.db.updateMany({
    collection: 'regions',
    where: { id: { in: [...new Set(ids)] } },
    data: { contentChangedAt: new Date().toISOString() },
    // A fixed order, so two writes stamping overlapping chains take their row locks alike.
    sort: 'id',
    returning: false,
    req,
  })
}

/**
 * Date each region and every ancestor of it. A region the tree cannot place is dated alone, as is
 * every region if the tree cannot be read.
 */
export async function stampRegionChains(
  req: PayloadRequest,
  regionIds: (number | null)[],
): Promise<void> {
  const leaves = regionIds.filter((id): id is number => id !== null)
  if (req.context.fixture || leaves.length === 0) return

  let ids = leaves
  try {
    const { chainById } = await getRegionTree(req)
    ids = leaves.flatMap((id) => chainById.get(id) ?? [id])
  } catch (error) {
    req.payload.logger.warn({ err: error, msg: 'Region ancestry unreadable; stamping the leaves' })
  }
  await stampRegions(req, ids)
}
