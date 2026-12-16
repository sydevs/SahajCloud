import type { PayloadRequest } from 'payload'

import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import {
  reportedMountsFor,
  setupPageRecord,
  supportsClassAddresses,
  verifiedHomeHost,
} from '@/lib/clients/site'
import { isAtFailureLimit } from '@/lib/clients/verification'
import { relationId } from '@/lib/utilities/relationId'
import type { Client } from '@/payload-types'

/** Another website holding a region's atlas links. */
export type RegionHolder = Pick<Client, 'id' | 'label' | 'title' | 'site'>

/**
 * The active website other than `exceptId` that holds a region's atlas links, or `null` while
 * nobody else does.
 *
 * ⚠ An inactive owner is no holder, as it owns nothing by the read rule (`CANONICAL_ELIGIBLE`):
 * counting it would lock its region until an admin noticed.
 */
export async function regionHolder(
  req: PayloadRequest,
  region: number,
  exceptId: number | undefined,
): Promise<RegionHolder | null> {
  const { docs } = await req.payload.find({
    collection: 'clients',
    where: {
      and: [
        { 'canonical.owned': { equals: true } },
        { enabled: { equals: true } },
        { region: { equals: region } },
        ...(exceptId == null ? [] : [{ id: { not_equals: exceptId } }]),
      ],
    },
    limit: 1,
    depth: 0,
    select: { label: true, title: true, site: true },
    overrideAccess: true,
    req,
  })
  return docs[0] ?? null
}

/**
 * Whether a website can hold its region's links on its own page: one per region, confirmed by a
 * check that still counts, and able to give each class its own address.
 */
export function canHoldRegion(client: Client): boolean {
  if (client.type === 'app' || client.enabled !== true || relationId(client.region) == null) {
    return false
  }
  const [report] = reportedMountsFor(client.embedMetadata as EmbedMetadata | null, client.site)
  return (
    client.site?.track !== 'iframe' &&
    report !== undefined &&
    supportsClassAddresses(report.record) &&
    verifiedHomeHost(client) !== null &&
    !isAtFailureLimit(setupPageRecord(client)?.failureCount)
  )
}
