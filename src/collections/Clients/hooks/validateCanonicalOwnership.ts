import type { CollectionBeforeChangeHook } from 'payload'

import { ValidationError } from 'payload'

import { getCanonicalFallbackClientId } from '@/lib/atlas/regionOwners'
import { regionClaim, regionHolder } from '@/lib/clients/regionClaim'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/lib/utilities/relationId'
import type { Client } from '@/payload-types'

/**
 * Enforce the rule that makes "who owns this region's atlas links?" answerable at all (#633).
 *
 * `client.region` alone cannot identify an owner — several clients map to one country — so
 * ownership is a flag (`canonical.owned`) with one owner per region. A claim by a confirmed
 * website takes the region from its holder in the same transaction, and an unconfirmed one is
 * refused. A worldwide client owns nothing, except the fallback `sy-atlas-config` names.
 * `data` is the merged document, not the patch, so only a claim runs the incumbent query.
 */
export const validateCanonicalOwnership: CollectionBeforeChangeHook = async ({
  data,
  originalDoc,
  req,
}) => {
  if (!data) return data
  const before = originalDoc as Partial<Client> | undefined
  const region = relationId(data.region)
  const wasOwned = Boolean(before?.canonical?.owned)

  // A move always releases: the old region's links must not silently follow the service.
  // Re-claiming the new region is the next Check's job.
  if (before && wasOwned && region !== relationId(before.region)) {
    data.canonical = { ...data.canonical, owned: false }
    return data
  }

  // An inactive owner is no incumbent, so another site may have taken the region
  // meanwhile: coming back releases it, as a move does, rather than making two.
  const reactivated = before && wasOwned && before.enabled !== true && data.enabled === true
  if (!data.canonical?.owned || (wasOwned && !reactivated)) return data

  if (region == null) {
    if (reactivated) return data
    const fallbackId = await getCanonicalFallbackClientId(req)
    if (before?.id != null && fallbackId === before.id) return data
    throw new ValidationError({
      collection: 'clients',
      errors: [
        {
          path: 'canonical.owned',
          message:
            'A website with a worldwide map can’t be the official site for a region’s classes. Set a region first, or name it as the fallback on the Atlas config.',
        },
      ],
    })
  }

  const incumbent = await regionHolder(req, region, before?.id)
  if (!incumbent) return data

  if (reactivated) {
    data.canonical = { ...data.canonical, owned: false }
    return data
  }

  if (regionClaim(data as Client) !== 'ready') {
    throw new ValidationError({
      collection: 'clients',
      errors: [
        {
          path: 'canonical.owned',
          message:
            `"${incumbent.label}" is already the official site for classes in this region. ` +
            'This website can take over once the Install tab shows its map is working.',
        },
      ],
    })
  }

  await req.payload.update({
    collection: 'clients',
    id: incumbent.id,
    data: { canonical: { owned: false } },
    depth: 0,
    overrideAccess: true,
    req: localeIsolatedReq(req),
  })
  return data
}
