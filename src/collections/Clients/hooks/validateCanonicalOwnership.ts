import type { CollectionBeforeChangeHook } from 'payload'

import { ValidationError } from 'payload'

import { getCanonicalFallbackClientId } from '@/lib/atlas/regionOwners'
import { canHoldRegion, regionHolder } from '@/lib/clients/regionClaim'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/lib/utilities/relationId'
import type { Client } from '@/payload-types'

/**
 * Enforce the rule that makes "who owns this region's atlas links?" answerable
 * at all (#633).
 *
 * `client.region` alone cannot identify an owner — several clients map to one
 * country. Ownership is therefore a flag (`canonical.owned`), set by the Install
 * tab's claim, plus a uniqueness rule:
 *
 * - at most one owning service per region. A claim by a confirmed website takes the region from
 *   the one holding it, in the same transaction, so its links are never homeless between the two.
 *   An unconfirmed one is refused, so visitors never land on a page without a map;
 * - a Worldwide service (no region) owns nothing, except the one
 *   `sy-atlas-config` names as the fallback, which owns every region no other
 *   service does;
 * - **ownership does not follow a region change.** An admin moving a service to
 *   another region clears the flag, and the next check claims the new region if
 *   it is free — the old region's links must not silently move with it.
 *
 * `data` is the whole merged document here, not the caller's patch, so
 * `owned: true` arrives with every write of an owner. Only a claim — a new
 * owner, or the flag turning on — runs the incumbent query; every other write,
 * the Install tab's saves and the report endpoint's included, skips it.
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

  // A move always releases; re-claiming the new region is the next Check's job.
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
            'A website with a worldwide map owns no region’s atlas links. Set a region first, or name it as the fallback on the Atlas config.',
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

  if (!canHoldRegion(data as Client)) {
    throw new ValidationError({
      collection: 'clients',
      errors: [
        {
          path: 'canonical.owned',
          message:
            `"${incumbent.label}" is already the home for this region’s atlas links. ` +
            'They can move here once this website’s map is confirmed on its Install tab.',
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
