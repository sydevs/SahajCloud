import type { PayloadRequest } from 'payload'

import { getRegionTree, reloadRegionTree } from '@/lib/atlas/regionTree'

/**
 * Stamp `regionIds` and every ancestor of each, in the write's transaction (`req`). The
 * region tree is read only once a region is named; one that cannot be read stamps the regions
 * named alone, and a region the request's tree predates is looked for in a fresh one.
 */
export async function stampRegionChains(
  req: PayloadRequest,
  regionIds: (number | null)[],
): Promise<void> {
  if (req.context.fixture) return
  const leaves = regionIds.filter((id): id is number => id !== null)
  if (leaves.length === 0) return

  let ids = leaves
  try {
    let { chainById } = await getRegionTree(req)
    if (leaves.some((id) => !chainById.has(id))) ({ chainById } = await reloadRegionTree(req))
    ids = leaves.flatMap((id) => chainById.get(id) ?? [id])
  } catch (error) {
    req.payload.logger.warn({ err: error, msg: 'Region ancestry unreadable; stamping the leaves' })
  }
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
