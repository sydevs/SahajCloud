import type { AtlasSitemapUrl } from '../../responseTypes'

import type { CanonicalOwner } from '@/lib/atlas/regionOwners'
import { relationId } from '@/lib/utilities/relationId'

/**
 * The pure rules behind `GET /api/atlas/sitemap`, kept out of the resolver so they are
 * unit-testable without a database: which regions a client owns, which classes a region's page
 * shows, and the order rows are answered in.
 */

/**
 * The regions whose canonical URLs `clientId` owns, as ids.
 *
 * Read off the resolved owner map rather than off the client's own
 * `canonical.region`, so the **nearest-ancestor** rule applies in this direction
 * too: a country-level owner's sitemap must not list a city that a nearer client
 * owns, because that city's canonical URLs point at the nearer client's domain.
 * Publishing them anyway would be a sitemap advertising somebody else's pages.
 *
 * Sorted ascending so a caller's `where: { id: { in: … } }` is stable.
 */
export function ownedRegionIds(
  ownerById: ReadonlyMap<number, CanonicalOwner>,
  clientId: number,
): number[] {
  const ids: number[] = []
  for (const [regionId, owner] of ownerById) {
    if (owner.clientId === clientId) ids.push(regionId)
  }
  return ids.sort((a, b) => a - b)
}

/** Every class at or beneath each region, keyed by region id. A region with none is absent. */
export function classesByRegion<Class extends { region?: unknown }>(
  classes: readonly Class[],
  chainById: ReadonlyMap<number, readonly number[]>,
): Map<number, Class[]> {
  const byRegion = new Map<number, Class[]>()
  for (const held of classes) {
    const regionId = relationId(held.region)
    if (regionId === null) continue
    for (const id of chainById.get(regionId) ?? [regionId]) {
      const list = byRegion.get(id)
      if (list) list.push(held)
      else byRegion.set(id, [held])
    }
  }
  return byRegion
}

/**
 * Rows by route, then by locale.
 *
 * By **code unit**, deliberately not `localeCompare`, whose ordering depends on the runtime's ICU
 * data: the body is edge-cached, so the same ownership has to serialize identically on every
 * instance.
 */
export function sortSitemapUrls(urls: readonly AtlasSitemapUrl[]): AtlasSitemapUrl[] {
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
  return [...urls].sort((a, b) => compare(a.route, b.route) || compare(a.locale, b.locale))
}
