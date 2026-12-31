import type { PayloadRequest } from 'payload'

import { getRegionTree } from '@/lib/atlas/regionTree'

/** Date these regions' pages now, beneath the hooks and in the write's transaction (`req`). */
export async function stampRegions(req: PayloadRequest, ids: number[]): Promise<void> {
  await req.payload.db.updateMany({
    collection: 'regions',
    where: { id: { in: [...new Set(ids)] } },
    // ⚠ `null` leaves `updatedAt` alone: an open region form reads a newer one as another's save.
    data: { contentChangedAt: new Date().toISOString(), updatedAt: null },
    // A fixed order, so two writes stamping overlapping chains take their row locks alike.
    sort: 'id',
    returning: false,
    req,
  })
}

/** Date each of these regions and every ancestor of it. */
export async function stampRegionChains(
  req: PayloadRequest,
  regionIds: (number | null)[],
): Promise<void> {
  const ids = regionIds.filter((id) => id !== null)
  if (ids.length === 0) return
  const { chainById } = await getRegionTree(req)
  await stampRegions(
    req,
    ids.flatMap((id) => chainById.get(id) ?? [id]),
  )
}
