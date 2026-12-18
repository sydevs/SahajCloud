import type { PayloadRequest } from 'payload'

import type { OverviewStatistics } from '@/lib/atlasOverview/statistics'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'

import { loadRegionContacts, type RegionContact } from './regionContacts'
import {
  loadManagerRegistrations,
  parseRegistrationQuery,
  type RegistrationListData,
  type RegistrationQuery,
} from '../../EventRegistrations/data'
import {
  type DashboardQuery,
  offerSections,
  type OpenItemsData,
  sectionHref,
} from '../shared/model'
import { loadHomeBase } from '../shared/rows'

export interface AtlasManagerData {
  canCreate: boolean
  items: OpenItemsData
  /** Who to ask for an event, when this manager may not create one. */
  regionContacts: RegionContact[]
  /** Read on the Registrations section alone. */
  registrations: null | RegistrationListData
  statistics: OverviewStatistics
}

/** A program manager's home: the events they manage, most urgent first. */
export async function getAtlasManagerData(
  req: PayloadRequest,
  dashboardQuery: DashboardQuery,
  registrationQuery: RegistrationQuery = parseRegistrationQuery(undefined),
): Promise<AtlasManagerData> {
  const now = new Date()
  const scope = { managerId: Number(req.user!.id), role: 'program' } as const
  const query = offerSections(dashboardQuery, ['items', 'registrations'])
  const [canCreate, base, registrations] = await Promise.all([
    req.payload.collections.events!.config.access.create!({ req: localeIsolatedReq(req) }),
    loadHomeBase({ now, query, req, scope }),
    query.section === 'registrations' ? loadManagerRegistrations(req, registrationQuery) : null,
  ])
  const mayCreate = canCreate === true
  // Every event on this home is the reader's own, so the tile and the section
  // count one set; `user-submissions` itself stays admin-only (#1069).
  const analytics = base.statistics.analytics.map((tile) =>
    tile.key === 'registrations' ? { ...tile, path: sectionHref('', 'registrations') } : tile,
  )
  return {
    canCreate: mayCreate,
    regionContacts: mayCreate ? [] : await loadRegionContacts(req, scope.managerId),
    registrations,
    ...base,
    statistics: { ...base.statistics, analytics },
  }
}
