import type { PaginatedDocs, PayloadRequest } from 'payload'

import { getNamedRegionTree, getRegionManagers, type NamedRegionTree } from '@/lib/atlas/regionTree'
import { loadRegionOverview, type RegionOverviewRow } from '@/lib/atlasOverview/regions'
import type { OverviewScope } from '@/lib/atlasOverview/scope'
import type { OverviewStatistics } from '@/lib/atlasOverview/statistics'
import { managerRoles } from '@/lib/notifications/managerRoles'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'
import { isAdminManager, isManager } from '@/plugins/access/adminOnly'
import { resolveOwnedRegionIds } from '@/plugins/access/regionSubtreeAccess'

import {
  loadManagerRegistrations,
  parseRegistrationQuery,
  type RegistrationListData,
  type RegistrationQuery,
} from '../../EventRegistrations/data'
import { type DashboardQuery, offerSections, type OpenItemsData, paginate } from '../shared/model'
import { loadHomeBase } from '../shared/rows'

interface AtlasRegionHome {
  allowed: true
  /** The breadcrumb trail, nearest last, for `SetStepNav`. */
  breadcrumbs: { label: string; url?: string }[]
  /** "<region> · N programs · M managers". */
  description: string
  items: OpenItemsData
  regions: PaginatedDocs<RegionOverviewRow>
  /** Read on the Registrations section alone: the reader's own classes, never the region's (#1069). */
  registrations: null | RegistrationListData
  /** Whether the reader runs a class of their own, which offers the Registrations section. */
  runsEvents: boolean
  statistics: OverviewStatistics
}

/** A union, so a refusal carries no zeroed copy of the home's shapes. */
export type AtlasRegionData = { allowed: false } | AtlasRegionHome

/**
 * A region manager's home, and an admin's view of one region.
 *
 * ⚠ **`?region=` is a URL anyone can type**, so a region manager outside their
 * own subtree is refused before anything is read; an admin may open any region.
 */
export async function getAtlasRegionData(
  req: PayloadRequest,
  dashboardQuery: DashboardQuery,
  registrationQuery: RegistrationQuery = parseRegistrationQuery(undefined),
): Promise<AtlasRegionData> {
  const runsEvents = isManager(req.user) && managerRoles(req.user).includes('program')
  const query = offerSections(
    dashboardQuery,
    runsEvents ? ['items', 'regions', 'registrations'] : ['items', 'regions'],
  )
  const now = new Date()
  const admin = isAdminManager(req.user)
  const managerId = admin ? null : Number(req.user!.id)
  const regionId = query.region || undefined
  const tree = await getNamedRegionTree(req)

  // `null` for an admin, who may open any region.
  const owned =
    regionId !== undefined && managerId !== null
      ? new Set(await resolveOwnedRegionIds(req, managerId))
      : null
  if (owned && !owned.has(regionId!)) return { allowed: false }

  const scope: OverviewScope = { managerId, regionId, role: 'region' }

  const [base, regionRows, managersById, registrations] = await Promise.all([
    loadHomeBase({ now, query, req, scope }),
    loadRegionOverview({ now, req: localeIsolatedReq(req), scope }),
    getRegionManagers(req),
    query.section === 'registrations' ? loadManagerRegistrations(req, registrationQuery) : null,
  ])

  const listed = new Set(regionRows.map((row) => row.id))
  const parentOf = (id: number) =>
    tree.chainById
      .get(id)
      ?.filter((link) => link !== id)
      .at(-1)
  // Without `?region=`, the owned subtrees' roots: summing every row would count a city once per ancestor.
  const roots =
    regionId === undefined
      ? regionRows.filter(
          (row) => !tree.chainById.get(row.id)?.some((id) => id !== row.id && listed.has(id)),
        )
      : regionRows.filter((row) => row.id === regionId)
  const programs = roots.reduce((sum, row) => sum + row.programs, 0)
  const managers = new Set(regionRows.flatMap((row) => managersById.get(row.id) ?? [])).size
  // The overview lists one level: the opened region's children, or a lone root's.
  const parentId = regionId ?? (roots.length === 1 ? roots[0]!.id : undefined)
  const levelRows =
    parentId === undefined ? roots : regionRows.filter((row) => parentOf(row.id) === parentId)

  return {
    ...base,
    allowed: true,
    breadcrumbs: breadcrumbsFor(regionId, tree, admin, owned),
    description: [
      regionId !== undefined && tree.chainById.has(regionId)
        ? nameOf(tree, regionId)
        : 'Your regions',
      `${programs} event${programs === 1 ? '' : 's'}`,
      `${managers} manager${managers === 1 ? '' : 's'}`,
    ].join(' · '),
    regions: paginate(levelRows, query.page, query.limit),
    registrations,
    runsEvents,
  }
}

const nameOf = (tree: NamedRegionTree, id: number) => tree.nameById.get(id)?.trim() || `#${id}`

/**
 * "Sahaj Atlas › Germany" for an admin, "Your regions › Upper Bavaria" for a
 * manager — the trail says whose map this is before it says where in it.
 * ⚠ An ancestor above a manager's own subtree is named but not linked: its home would refuse them.
 */
function breadcrumbsFor(
  regionId: number | undefined,
  tree: NamedRegionTree,
  admin: boolean,
  owned: null | Set<number>,
): AtlasRegionHome['breadcrumbs'] {
  const root = { label: admin ? 'Sahaj Atlas' : 'Your regions', url: '/admin' }
  const chain = regionId === undefined ? undefined : tree.chainById.get(regionId)
  if (regionId === undefined || !chain) return [root]
  const trail = [...new Set(chain)]
    .filter((id) => id !== regionId && tree.chainById.has(id))
    .map((id) => ({
      label: nameOf(tree, id),
      ...((!owned || owned.has(id)) && { url: `/admin?region=${id}` }),
    }))
  return [root, ...trail, { label: nameOf(tree, regionId) }]
}
