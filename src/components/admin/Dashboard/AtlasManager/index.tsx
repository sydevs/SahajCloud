import type { PayloadRequest } from 'payload'

import { CalendarIcon } from '@payloadcms/ui'

import { AskToAddButton } from './AskToAddButton'
import { getAtlasManagerData } from './data'
import { CenteredNotice } from '../../CenteredNotice'
import { parseRegistrationQuery } from '../../EventRegistrations/data'
import { RegistrationsList } from '../../EventRegistrations/RegistrationsList'
import styles from '../shared/Dashboard.module.css'
import { AddProgramButton, HomeHeader } from '../shared/HomeHeader'
import { parseDashboardQuery } from '../shared/model'
import { OpenItemsList } from '../shared/OpenItemsList'
import { SectionTabs } from '../shared/SectionTabs'
import { StatTiles } from '../shared/StatTiles'

type AtlasManagerProps = {
  req: PayloadRequest
  searchParams?: Record<string, string | string[] | undefined>
}

/** The Sahaj Atlas home for a program manager: what is waiting on their own classes. */
export default async function AtlasManager({ req, searchParams }: AtlasManagerProps) {
  const { canCreate, items, regionContacts, registrations, statistics } = await getAtlasManagerData(
    req,
    parseDashboardQuery(searchParams),
    parseRegistrationQuery(searchParams),
  )

  if (!statistics.analytics.find((tile) => tile.key === 'programs')?.value) {
    return (
      <section aria-label="Your events" className={styles.home}>
        <CenteredNotice
          icon={<CalendarIcon />}
          title={canCreate ? 'Your first event starts here' : 'A home for your events'}
        >
          <p>
            {canCreate
              ? 'Add the details, save a draft, and publish when you’re ready. We’ll help people find their way to you.'
              : 'Once a region manager assigns an event to you, you can keep its details up to date here.'}
          </p>
          {canCreate && (
            <>
              <AddProgramButton>Add your first event</AddProgramButton>
              <p>Nothing goes live until you publish.</p>
            </>
          )}
        </CenteredNotice>
      </section>
    )
  }

  return (
    <section aria-label="Your events" className={styles.home}>
      <HomeHeader
        action={
          canCreate ? (
            <AddProgramButton>Add new event</AddProgramButton>
          ) : regionContacts.length > 0 ? (
            <AskToAddButton contacts={regionContacts} />
          ) : null
        }
        subtitle="Manage your events and keep their public details up to date."
        title="Your events"
      />
      <StatTiles label="Statistics" note="Last 30 days" tiles={statistics.analytics} />
      {statistics.mostRegistered ? (
        <p className={styles.closingNote}>
          Most registered: {statistics.mostRegistered.title} ·{' '}
          {statistics.mostRegistered.registrations} sign-ups
        </p>
      ) : null}
      {/* Events counts the whole list, which is every event this manager runs;
          the meter beside it is what counts the open ones. */}
      <SectionTabs
        active={items.query.section}
        progress={items.progress}
        tabs={[
          { count: items.counts.all, label: 'Events', value: 'items' },
          { count: null, label: 'Registrations', value: 'registrations' },
        ]}
      />
      {items.query.section === 'registrations' ? (
        <RegistrationsList data={registrations} />
      ) : (
        <OpenItemsList data={items} emptyBanner="All clear. Every event is on track." />
      )}
    </section>
  )
}
