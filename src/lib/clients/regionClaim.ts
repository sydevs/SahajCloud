import type { PayloadRequest } from 'payload'

import { CANONICAL_ELIGIBLE } from '@/lib/atlas/regionOwners'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import {
  reportedMountsFor,
  setupPageRecord,
  supportsClassAddresses,
  TRACKS,
  verifiedHomeHost,
} from '@/lib/clients/site'
import { isAtFailureLimit } from '@/lib/clients/verification'
import { relationId } from '@/lib/utilities/relationId'
import type { Client } from '@/payload-types'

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
): Promise<Pick<Client, 'id' | 'label' | 'title' | 'site'> | null> {
  const { docs } = await req.payload.find({
    collection: 'clients',
    where: {
      and: [
        ...CANONICAL_ELIGIBLE,
        { region: { equals: region } },
        ...(exceptId == null ? [] : [{ id: { not_equals: exceptId } }]),
      ],
    },
    limit: 1,
    pagination: false,
    depth: 0,
    select: { label: true, title: true, site: true },
    overrideAccess: true,
    req,
  })
  return docs[0] ?? null
}

/**
 * Where a website stands on holding its region's atlas links.
 *
 * `never`: an iframe, or a page whose latest report can't give each class its own address —
 * confirming the map would not change that. `ready`: one region, confirmed by a check that still
 * counts, and able to give each class its own address. `not-yet`: everything else.
 */
export function regionClaim(
  client: Pick<Client, 'enabled' | 'region' | 'site' | 'canonical' | 'embedMetadata'>,
): 'never' | 'not-yet' | 'ready' {
  const track = client.site?.track
  const [report] = reportedMountsFor(client.embedMetadata as EmbedMetadata | null, client.site)
  const classAddresses = report !== undefined && supportsClassAddresses(report.record)
  if ((track && !TRACKS[track].classAddresses) || (report !== undefined && !classAddresses)) {
    return 'never'
  }
  if (client.enabled !== true || relationId(client.region) == null) return 'not-yet'
  return classAddresses &&
    verifiedHomeHost(client) !== null &&
    !isAtFailureLimit(setupPageRecord(client)?.failureCount)
    ? 'ready'
    : 'not-yet'
}
