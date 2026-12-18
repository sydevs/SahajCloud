import type { FieldPaths, PayloadRequest, ServerComponentProps } from 'payload'

import { ownerForRegion } from '@/lib/atlas/regionOwners'
import { canHoldRegion, cannotHoldRegion } from '@/lib/clients/regionClaim'
import { primaryPageUrl } from '@/lib/clients/site'
import { relationId } from '@/lib/utilities/relationId'
import { isAdminManager } from '@/plugins/access'

import { type RegionLinks, RegionOwnershipStatus, type SiteRef } from './RegionOwnershipStatus'
import { loadInstallRecord } from '../InstallGuide/installRecord'

/**
 * Who holds the atlas links of the saved region, or `null` where there is nothing to say: an app,
 * a new record, or a website with a worldwide map.
 *
 * ⚠ For admins alone, as the Config tab is: it names another website by its internal name. The
 * loader reads the stored row by id under its own gate, never the form's `data`.
 */
async function loadRegionLinks(
  req: PayloadRequest,
  docID: number | string | undefined,
): Promise<RegionLinks | null> {
  const id = Number(docID)
  if (docID == null || !Number.isInteger(id) || !isAdminManager(req.user)) return null

  const record = await loadInstallRecord(req, id)
  if (!record || record.client.type === 'app') return null
  const { client, holder, owned } = record

  const region = relationId(client.region)
  if (region === null) {
    return owned ? { region, regionName: null, state: 'owned' } : null
  }

  const regionName =
    (typeof client.region === 'object' ? client.region?.name : null) ?? 'this region'
  if (owned) return { region, regionName, state: 'owned' }
  if (cannotHoldRegion(client)) return { region, regionName, state: 'unable' }

  if (holder) {
    return {
      region,
      regionName,
      state: 'held',
      clientId: id,
      holder: { name: holder.label, url: primaryPageUrl(holder.site) },
      movable: canHoldRegion(client),
    }
  }
  return {
    region,
    regionName,
    state: 'unclaimed',
    officialSite: await officialSite(req, region, id),
  }
}

/** The official site of a region no website claims: its nearest claimed parent's, else the fallback. */
async function officialSite(
  req: PayloadRequest,
  region: number,
  self: number,
): Promise<SiteRef | null> {
  const owner = await ownerForRegion(req, region)
  if (!owner || owner.clientId === self) return null
  const site = await req.payload.findByID({
    collection: 'clients',
    id: owner.clientId,
    depth: 0,
    select: { label: true },
    overrideAccess: true,
    disableErrors: true,
  })
  return { name: site?.label ?? owner.domain, url: `https://${owner.domain}${owner.mount}` }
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
