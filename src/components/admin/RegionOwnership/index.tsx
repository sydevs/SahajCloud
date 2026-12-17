import type { FieldPaths, PayloadRequest, ServerComponentProps } from 'payload'

import { canHoldRegion, regionHolder } from '@/collections/Clients/regionClaim'
import { ownedHost } from '@/lib/clients/site'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/lib/utilities/relationId'
import { isAdminManager } from '@/plugins/access'

import { type RegionLinks, RegionOwnershipStatus } from './RegionOwnershipStatus'

/**
 * Who holds the atlas links of the saved region, or `null` where there is nothing to say: an app,
 * a new record, or a website with a worldwide map.
 *
 * ⚠ For admins alone, as the Config tab is: it names another website by its internal name. Read
 * from the stored row by id, never from the form's `data` (`docs/rules/admin-ui.md`).
 */
async function loadRegionLinks(
  req: PayloadRequest,
  docID: number | string | undefined,
): Promise<RegionLinks | null> {
  const id = Number(docID)
  if (docID == null || !Number.isInteger(id) || !isAdminManager(req.user)) return null

  // Server components render concurrently, so each read takes its own `req`.
  const client = await req.payload.findByID({
    collection: 'clients',
    id,
    depth: 1,
    select: {
      type: true,
      enabled: true,
      region: true,
      site: true,
      canonical: true,
      embedMetadata: true,
    },
    populate: { regions: { name: true } },
    overrideAccess: true,
    disableErrors: true,
    req: localeIsolatedReq(req),
  })
  if (!client || client.type === 'app') return null

  const region = relationId(client.region)
  const owned = ownedHost(client) !== null
  if (region === null) {
    return owned ? { region, regionName: null, state: 'owned' } : null
  }

  const regionName =
    (typeof client.region === 'object' ? client.region?.name : null) ?? 'this region'
  if (owned) return { region, regionName, state: 'owned' }

  const holder = await regionHolder(localeIsolatedReq(req), region, client.id)
  if (holder) {
    return {
      region,
      regionName,
      state: 'held',
      clientId: client.id,
      holder: holder.label,
      movable: canHoldRegion(client),
    }
  }
  return {
    region,
    regionName,
    state: client.site?.track === 'iframe' ? 'unable' : 'unclaimed',
  }
}

/**
 * The `Description` of `Clients.region`: what the region does for this website or app, then who
 * holds its atlas links. The field declares an empty `afterInput` beside it, which is what makes
 * Payload render it again after a save (`ManagerContacts`).
 */
export default async function RegionOwnership({
  data,
  id,
  path,
  req,
}: Pick<FieldPaths, 'path'> & Pick<ServerComponentProps, 'data' | 'id' | 'req'>) {
  const links = await loadRegionLinks(req, id ?? (data as { id?: number | string } | undefined)?.id)
  return <RegionOwnershipStatus links={links} path={path} />
}
