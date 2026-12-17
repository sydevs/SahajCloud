import type { PayloadRequest } from 'payload'

import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

import {
  getCanonicalFallbackClientId,
  loadRegionClaims,
  resolveOwnersByRegion,
} from './regionOwners'
import { getRegionTree } from './regionTree'

/**
 * Which client's list a class's registrants join (#1022): the nearest region up its chain whose
 * client has a list, else the `sy-atlas-config` fallback client's, else none. Opt-ins follow the
 * class, not the host that embedded it, and `offersMailingList` and `deliverSubscribe` both
 * answer from {@link mailingListClientFor}. ⚠ **Not canonical ownership** (`regionOwners.ts`).
 */

const OWNERS_MEMO_KEY = 'atlas:mailingListOwners'
const FALLBACK_MEMO_KEY = 'atlas:mailingListFallback'

/**
 * A client whose list can take an address: the same non-blank fields
 * `isMailingListConfigured` demands at delivery, so a half-filled list is never
 * offered and never hides a complete one further up. An inactive client is
 * not signed off, and an app's region only says where its map opens.
 */
const LIST_ELIGIBLE = [
  { 'mailingList.provider': { exists: true } },
  { 'mailingList.listId': { exists: true } },
  { 'mailingList.listId': { not_equals: '' } },
  { 'mailingList.apiKey': { exists: true } },
  { 'mailingList.apiKey': { not_equals: '' } },
  { enabled: { equals: true } },
  { type: { not_equals: 'app' } },
] as const

async function loadMailingListOwners(req: PayloadRequest): Promise<Map<number, number>> {
  const [{ chainById }, direct] = await Promise.all([
    getRegionTree(req),
    loadRegionClaims(req, LIST_ELIGIBLE, (row) => row.id),
  ])
  return resolveOwnersByRegion(chainById, direct)
}

async function loadFallbackListClient(req: PayloadRequest): Promise<number | null> {
  const clientId = await getCanonicalFallbackClientId(req)
  if (clientId == null) return null

  const { docs } = await req.payload.find({
    collection: 'clients',
    where: { and: [{ id: { equals: clientId } }, ...LIST_ELIGIBLE] },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })
  return docs[0]?.id ?? null
}

/** The client whose list a class in `regionId` sends opt-ins to, or `null` when none applies. */
export async function mailingListClientFor(
  req: PayloadRequest,
  regionId: number | null,
): Promise<number | null> {
  const owners = await memoizeOnRequest(req, OWNERS_MEMO_KEY, () => loadMailingListOwners(req))
  const owner = regionId == null ? undefined : owners.get(regionId)
  // Asked only on a miss: an owned region never pays for the fallback's reads.
  return owner ?? memoizeOnRequest(req, FALLBACK_MEMO_KEY, () => loadFallbackListClient(req))
}
