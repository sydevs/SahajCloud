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
import { type DashboardQuery, offerSections, type OpenItemsData } from '../shared/model'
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
  return {
    canCreate: mayCreate,
    regionContacts: mayCreate ? [] : await loadRegionContacts(req, scope.managerId),
    registrations,
    ...base,
  }
}
