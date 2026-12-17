import type { PayloadRequest } from 'payload'

import { cache } from 'react'

import { regionHolder } from '@/collections/Clients/regionClaim'
import { getCanonicalFallbackClientId } from '@/lib/atlas/regionOwners'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import { ownedHost } from '@/lib/clients/site'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { relationId } from '@/lib/utilities/relationId'
import type { Client } from '@/payload-types'

import { appInstall } from './appModel'
import {
  type BannerContent,
  installBanners,
  installForRecord,
  installNeedsAttention,
  type Milestone,
  type RegionStanding,
} from './installModel'
import { readAsRequestUser } from '../helpers/readAsRequestUser'

interface InstallRecord {
  client: Pick<
    Client,
    | 'type'
    | 'roles'
    | 'enabled'
    | 'site'
    | 'region'
    | 'canonical'
    | 'embedMetadata'
    | 'language'
    | 'appReport'
  >
  /** Whether the website or app has the atlas role, and so an install at all. */
  atlas: boolean
  /** Whether it is the home for its region's links right now (`ownedHost`). Never, for an app. */
  owned: boolean
  region: RegionStanding
  /**
   * The website holding this region's links, for a surface that may name it internally.
   *
   * ⚠ Admins only, and never folded into `region`: `InstallView` hands that object to a client
   * component, so a listed manager's browser would receive the internal name an admin gave the
   * other website. `region.heldBy` is the public name every reader may see.
   */
  holder: Pick<Client, 'id' | 'label' | 'site' | 'title'> | null
  /** What the Install tab says about the install, for the surfaces outside it. */
  banners: BannerContent[]
  /** Whether those banners are worth showing where nobody came to look. */
  attention: boolean
  milestones: Milestone[]
}

/**
 * An install, off its stored row, for the server components that show it: the
 * edit form's banners, the Atlas tab's summary, and an app's whole Install tab.
 *
 * ⚠ **`readAsRequestUser` has to come first.** A `form-state` request names its
 * own `id` past nothing but `canAccessAdmin`, so without a read under the
 * caller's own access any manager is handed any website's address, region and
 * install progress (#1126, `docs/rules/admin-ui.md`). Gating here rather than
 * at each caller is what covers the next one.
 *
 * Wrapped in React's `cache`, so one request reads the row once however many of
 * them render — and so both count the same milestones. ⚠ The key is the
 * caller's own `req`: copying it here would miss the memo on every call.
 */
export const loadInstallRecord = cache(
  async (req: PayloadRequest, id: number): Promise<InstallRecord | null> => {
    const permitted = await readAsRequestUser(req, 'clients', id, { enabled: true })
    if (!permitted) return null

    // Past the gate, `overrideAccess` so the summary reads the same for every
    // caller the row admits — including one whose roles do not reach `regions`,
    // where the populate below would otherwise degrade to a bare id.
    const client = (await req.payload.findByID({
      collection: 'clients',
      id,
      depth: 1,
      select: {
        type: true,
        roles: true,
        enabled: true,
        site: true,
        region: true,
        canonical: true,
        embedMetadata: true,
        language: true,
        appReport: true,
      },
      populate: { regions: { name: true } },
      overrideAccess: true,
      disableErrors: true,
      req: localeIsolatedReq(req),
    })) as InstallRecord['client'] | null
    if (!client) return null

    const atlas = Boolean(client.roles?.includes('sahaj-atlas-client'))
    if (client.type === 'app') {
      const region = { name: regionNameOf(client.region), fallback: false, heldBy: null }
      return { client, atlas, owned: false, region, holder: null, ...appInstall(client.appReport) }
    }

    const owned = ownedHost(client) !== null
    const { holder, region } = await regionStanding(req, { id, region: client.region, owned })
    const { model, milestones } = installForRecord({
      site: client.site,
      language: client.language,
      pages: client.canonical?.pages,
      embedMetadata: (client.embedMetadata ?? null) as EmbedMetadata | null,
      owned,
      region,
    })
    return {
      client,
      atlas,
      owned,
      region,
      holder,
      banners: installBanners(model),
      attention: installNeedsAttention(model),
      milestones,
    }
  },
)

/** The region's name, `'Set'` when it cannot be read, `null` for a worldwide map. */
function regionNameOf(region: Client['region']): string | null {
  if (relationId(region) == null) return null
  return region && typeof region === 'object' ? (region.name ?? 'Set') : 'Set'
}

/**
 * Who holds the region's atlas links, with the holder's own row beside the standing: `heldBy` is
 * named for a manager of *this* website, by the other one's public address, never by the internal
 * name an admin gave it.
 */
async function regionStanding(
  req: PayloadRequest,
  client: { id: number; region: Client['region']; owned: boolean },
): Promise<{ holder: InstallRecord['holder']; region: RegionStanding }> {
  const name = regionNameOf(client.region)
  const regionId = relationId(client.region)
  if (regionId === null) {
    const fallbackId = await getCanonicalFallbackClientId(localeIsolatedReq(req))
    return { holder: null, region: { name, fallback: fallbackId === client.id, heldBy: null } }
  }
  if (client.owned) return { holder: null, region: { name, fallback: false, heldBy: null } }
  const holder = await regionHolder(localeIsolatedReq(req), regionId, client.id)
  return {
    holder,
    region: {
      name,
      fallback: false,
      heldBy: holder ? (holder.site?.domain ?? holder.title ?? 'another website') : null,
    },
  }
}
