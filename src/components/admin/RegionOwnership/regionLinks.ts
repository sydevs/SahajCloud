import type { RegionLinks, SiteRef } from './RegionOwnershipStatus'
import type { PayloadRequest } from 'payload'

import { formatAdminURL } from 'payload/shared'

import { ownerForRegion } from '@/lib/atlas/regionOwners'
import { regionClaim } from '@/lib/clients/regionClaim'
import { primaryPageUrl } from '@/lib/clients/site'
import { relationId } from '@/lib/utilities/relationId'
import type { Client } from '@/payload-types'
import { isAdminManager } from '@/plugins/access'

import { loadInstallRecord } from '../InstallGuide/installRecord'

/**
 * Which website is the official site for the saved region's classes, or `null` where there is
 * nothing to say: an app, a new record, or a website with a worldwide map.
 *
 * ⚠ A listed manager reads it too, on the Install tab, so another website is named by its internal
 * name for an admin alone, and by its public one otherwise. `loadInstallRecord` is the row's gate.
 */
export async function loadRegionLinks(
  req: PayloadRequest,
  docID: number | string | undefined,
): Promise<RegionLinks | null> {
  const id = Number(docID)
  if (docID == null || !Number.isInteger(id)) return null

  const record = await loadInstallRecord(req, id)
  if (!record || record.client.type === 'app') return null
  const { client, holder, owned } = record
  const admin = isAdminManager(req.user)
  const installUrl = formatAdminURL({
    adminRoute: req.payload.config.routes.admin,
    path: `/collections/clients/${id}/install`,
  })
  const base = { admin, installUrl }

  const region = relationId(client.region)
  if (region === null) {
    return owned ? { ...base, region, regionName: null, state: 'owned' } : null
  }

  const regionName =
    (typeof client.region === 'object' ? client.region?.label : null) ?? 'this region'
  if (owned) return { ...base, region, regionName, state: 'owned' }
  const claim = regionClaim(client)
  if (claim === 'never') return { ...base, region, regionName, state: 'unable' }

  if (holder) {
    return {
      ...base,
      region,
      regionName,
      state: 'held',
      clientId: id,
      holder: { name: siteName(holder, admin), url: primaryPageUrl(holder.site) },
      movable: claim === 'ready',
    }
  }
  return {
    ...base,
    region,
    regionName,
    state: 'unclaimed',
    officialSite: await officialSite(req, region, id, admin),
  }
}

type Named = Pick<Client, 'label' | 'title'> & {
  site?: Pick<NonNullable<Client['site']>, 'domain'> | null
}

/** The internal name for an admin; for anyone else the public one, or the domain. */
const siteName = (site: Named, admin: boolean, domain?: string): string =>
  (admin ? site.label : site.title) || site.site?.domain || domain || 'Another website'

/** The official site of a region no website claims: its nearest claimed parent's, else the fallback. */
async function officialSite(
  req: PayloadRequest,
  region: number,
  self: number,
  admin: boolean,
): Promise<SiteRef | null> {
  const owner = await ownerForRegion(req, region)
  if (!owner || owner.clientId === self) return null
  const site = await req.payload.findByID({
    collection: 'clients',
    id: owner.clientId,
    depth: 0,
    select: { label: true, title: true },
    overrideAccess: true,
    disableErrors: true,
  })
  return {
    name: site ? siteName(site, admin, owner.domain) : owner.domain,
    url: `https://${owner.domain}${owner.mount}`,
  }
}
