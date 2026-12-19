import type { PayloadRequest } from 'payload'

import { getRegionTree } from '@/lib/atlas/regionTree'

/**
 * Stamp `regionIds` and every ancestor of each, in the write's transaction (`req`). The
 * region tree is read only once a region is named, and a region it cannot place — one created
 * after this request memoized it — is stamped on its own, as is every region if the tree cannot
 * be read at all.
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
    const { chainById } = await getRegionTree(req)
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
