import type { FieldPaths, PayloadRequest, ServerComponentProps } from 'payload'

import { canHoldRegion } from '@/collections/Clients/regionClaim'
import { relationId } from '@/lib/utilities/relationId'
import { isAdminManager } from '@/plugins/access'

import { type RegionLinks, RegionOwnershipStatus } from './RegionOwnershipStatus'
import { loadInstallRecord } from '../InstallGuide/installRecord'

/**
 * Who holds the atlas links of the saved region, or `null` where there is nothing to say: an app,
 * a new record, or a website with a worldwide map.
 *
 * ⚠ For admins alone, as the Config tab is: it names another website by its internal name. Read
 * from the stored row by id, never from the form's `data` (`docs/rules/admin-ui.md`) — which is
 * what `loadInstallRecord` does, under its own access gate and one React `cache` with the edit
 * form's banners, so the two render on one `clients` read and one holder query.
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

  if (holder) {
    return {
      region,
      regionName,
      state: 'held',
      clientId: id,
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
