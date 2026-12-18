import type { PayloadRequest } from 'payload'

import { SetStepNav } from '@payloadcms/ui'

import { managerRoles } from '@/lib/notifications/managerRoles'
import { isManager } from '@/plugins/access/adminOnly'

import { getAtlasRegionData } from './data'
import { CenteredNotice } from '../../CenteredNotice'
import { loadManagerRegistrations, parseRegistrationQuery } from '../../EventRegistrations/data'
import styles from '../shared/Dashboard.module.css'
import { AddProgramButton, HomeHeader } from '../shared/HomeHeader'
import { parseDashboardQuery } from '../shared/model'
import { OpenItemsList } from '../shared/OpenItemsList'
import { RegionOverviewTable } from '../shared/RegionOverviewTable'
import { RegistrationsSection } from '../shared/RegistrationsSection'
import { SectionTabs } from '../shared/SectionTabs'
import { StatTiles } from '../shared/StatTiles'

type AtlasRegionProps = {
  req: PayloadRequest
  searchParams?: Record<string, string | string[] | undefined>
}

/**
 * The Sahaj Atlas home for a region manager, and an admin's view of one region.
 * A region outside the reader's own subtree renders the refusal, decided before
 * anything is read.
 */
export default async function AtlasRegion({ req, searchParams }: AtlasRegionProps) {
  const query = parseDashboardQuery(searchParams)
  // A region manager who runs classes of their own reads those registrants
  // here; the region's other classes stay their own managers' (#1069).
  const runsEvents = isManager(req.user) && managerRoles(req.user).includes('program')
  const showRegistrations = runsEvents && query.section === 'registrations'
  const [data, registrations] = await Promise.all([
    getAtlasRegionData(req, query),
    showRegistrations ? loadManagerRegistrations(req, parseRegistrationQuery(searchParams)) : null,
  ])
  if (!data.allowed) {
    return (
      <CenteredNotice fullHeight title="You don’t look after this region">
        <p>Ask an admin to add you to it, or go back to the regions you manage.</p>
      </CenteredNotice>
    )
  }
  const { items, regions, statistics } = data

  return (
    <section aria-label="Your regions" className={styles.home}>
      {/* A region opened from the overview needs the trail to say which subtree it is. */}
      <SetStepNav nav={data.breadcrumbs} />
      <HomeHeader
        action={<AddProgramButton>Add new event</AddProgramButton>}
        subtitle={data.description}
        title="Your regions"
      />
      <StatTiles label="Verification health" tiles={statistics.health} />
      <StatTiles label="Statistics" note="Last 30 days" tiles={statistics.analytics} />
      <SectionTabs
        active={
          showRegistrations
            ? 'registrations'
            : items.query.section === 'regions'
              ? 'regions'
              : 'items'
        }
        progress={items.progress}
        tabs={[
          { count: items.progress?.open ?? items.counts.all, label: 'Open items', value: 'items' },
          { count: null, label: 'Regions overview', value: 'regions' },
          ...(runsEvents
            ? [{ count: null, label: 'Registrations', value: 'registrations' as const }]
            : []),
        ]}
      />
      {items.query.section === 'regions' ? (
        <RegionOverviewTable label="Region" rows={regions} subtree />
      ) : showRegistrations ? (
        <RegistrationsSection data={registrations} />
      ) : (
        <OpenItemsList
          data={items}
          emptyBanner="All clear. Every event in your regions is on track."
          showMine
        />
      )}
    </section>
  )
}
