import type { PayloadRequest } from 'payload'

import type { ClientRow } from '@/lib/atlas/regionOwners'
import { getRegionTree } from '@/lib/atlas/regionTree'
import type { RequestingPage } from '@/lib/atlas/requestingPage'
import { findMapPage, mapPages } from '@/lib/clients/mapPages'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'

const CALLER_MEMO_KEY = 'atlas:callerClient'

/** The requesting service's row, read once per request. */
function getCaller(req: PayloadRequest): Promise<ClientRow | null> {
  return memoizeOnRequest(req, CALLER_MEMO_KEY, async () => {
    // A manager (the local auto-login included) asks as nobody's page.
    if (req.user?.collection !== 'clients') return null
    const { docs } = await req.payload.find({
      collection: 'clients',
      where: { id: { equals: req.user.id } },
      limit: 1,
      depth: 0,
      pagination: false,
      overrideAccess: true,
      select: { region: true, site: true, language: true, embedMetadata: true, canonical: true },
      req,
    })
    return (docs[0] as ClientRow | undefined) ?? null
  })
}

/**
 * The route the requesting page shows bare — its home view (sydevs/SahajAtlasWeb#667) — or
 * `undefined` when it shows the world list.
 *
 * The page is the one the host named, else the setup page. Its home view is the one the host sent
 * with it (`RequestingPage.home`), else the one its map page records (`mapPages`: what its marker
 * attested, else what its script reported); a page that names none, or an address that is none of
 * the service's map pages, shows the region the service claims, as the widget does. Not gated on
 * ownership: this is what the page shows, not who may publish it.
 */
export async function callerHomeRoute(
  req: PayloadRequest,
  requesting?: RequestingPage,
): Promise<string | undefined> {
  if (requesting?.home) return requesting.home

  const caller = await getCaller(req)
  if (!caller) return undefined

  const { pathById } = await getRegionTree(req)
  const regionId = relationId(caller.region)
  const region = regionId == null ? undefined : pathById.get(regionId)
  if (requesting?.home === null) return region

  const pages = mapPages(caller)
  const page = requesting?.page
    ? findMapPage(pages, requesting.page)
    : pages.find(({ setup }) => setup)
  return page?.home ?? region
}
