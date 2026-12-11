import type { PayloadRequest } from 'payload'

import type { ClientRow } from '@/lib/atlas/regionOwners'
import { getHomeOverride } from '@/lib/atlas/regionOwners'
import { getRegionTree } from '@/lib/atlas/regionTree'
import { isHomeRoute } from '@/lib/clients/canonical'
import { reportedHome } from '@/lib/clients/languagePages'
import { isPrimaryPage, normalizeMountPath, pageOf, siteHosts } from '@/lib/clients/site'
import { splitMountKey } from '@/lib/clients/verification'
import { relationId } from '@/lib/utilities/relationId'
import { memoizeOnRequest } from '@/lib/utilities/requestMemo'
import { normalizeHost } from '@/plugins/usage/originEnforcement'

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
      select: { region: true, site: true, embedMetadata: true, canonical: true },
      req,
    })
    return (docs[0] as ClientRow | undefined) ?? null
  })
}

/**
 * The route the requesting page shows bare — its home view (sydevs/SahajAtlasWeb#667) — or
 * `undefined` when it shows the world list.
 *
 * `page` is the page's own bare address, as the widget's host sends it. A `home` the host sent
 * with it wins (`setHomeOverride`), an empty one naming none, then what the page's marker
 * attested, then what its script last reported; a page that names no home view, or an address
 * that matches none of the service's pages, shows the region the service claims, as the widget
 * does. Not gated on ownership: this is what the page shows, not who may publish it.
 */
export async function callerHomeRoute(
  req: PayloadRequest,
  page?: string,
): Promise<string | undefined> {
  const sent = getHomeOverride(req, req.user?.collection === 'clients' ? req.user.id : undefined)
  if (sent?.home) return sent.home

  const caller = await getCaller(req)
  if (!caller) return undefined

  const { pathById } = await getRegionTree(req)
  const regionId = relationId(caller.region)
  const fallback = regionId == null ? undefined : pathById.get(regionId)
  if (sent) return fallback
  const declared = (home: string | null | undefined) => (isHomeRoute(home) ? home : fallback)

  const verified = caller.canonical?.verification?.verified
  const at = page ? pageOf(page) : null
  if (!at || isPrimaryPage(caller.site, at.host, at.mount)) {
    if (verified && isPrimaryPage(caller.site, verified.domain, verified.mount ?? '/')) {
      return declared(verified.home)
    }
    return caller.site?.page
      ? declared(reportedHome(caller.embedMetadata, caller.site, caller.site.page))
      : fallback
  }

  if (!siteHosts(caller.site?.domain).includes(at.host)) return fallback
  for (const [key, stored] of Object.entries(caller.canonical?.pages ?? {})) {
    const parts = splitMountKey(key)
    if (
      stored.verifiedAt &&
      parts &&
      normalizeHost(parts.domain) === at.host &&
      normalizeMountPath(parts.mount) === at.mount
    ) {
      return declared(stored.home)
    }
  }
  return declared(reportedHome(caller.embedMetadata, { domain: caller.site?.domain }, at.mount))
}
