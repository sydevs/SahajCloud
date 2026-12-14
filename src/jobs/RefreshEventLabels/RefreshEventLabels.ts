import type { PayloadRequest, TaskConfig } from 'payload'

import { updateEventBookkeeping } from '@/lib/events/updateEventWithoutValidation'

/**
 * Restamp the stored `label` of every published class hanging off a region
 * whose name changed. An online class, or one with no venue or street, is
 * labelled with its auto-title "…at <region>", and only a save restamps it.
 *
 * Queued by the Regions `queueEventLabelRefresh` hook. The write is an empty
 * update, so `stampEventLabel` recomputes from the stored row.
 *
 * ⚠ **A draft is left alone**, as `LocalizeEventAddress` leaves it: the write
 * lands on the main row, and its own next save restamps it.
 */
export const RefreshEventLabels: TaskConfig<'refreshEventLabels'> = {
  slug: 'refreshEventLabels',
  label: 'Refresh Event Labels',
  retries: 2,
  inputSchema: [{ name: 'regionId', type: 'number', required: true }],
  outputSchema: [{ name: 'refreshed', type: 'number', required: true }],
  handler: async ({ input, req }) => ({
    output: { refreshed: await refreshEventLabels(req, Number(input.regionId)) },
  }),
}

export async function refreshEventLabels(req: PayloadRequest, regionId: number): Promise<number> {
  const { docs } = await req.payload.find({
    collection: 'events',
    where: { and: [{ region: { equals: regionId } }, { _status: { equals: 'published' } }] },
    depth: 0,
    pagination: false,
    overrideAccess: true,
    select: { label: true },
    req,
  })
  for (const { id } of docs) {
    await updateEventBookkeeping({ payload: req.payload, id, data: {}, req })
  }
  return docs.length
}
