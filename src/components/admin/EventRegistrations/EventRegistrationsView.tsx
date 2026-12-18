'use client'

import type { EventRegistrationsData } from './data'

import { Button, CalendarIcon, Gutter } from '@payloadcms/ui'

import styles from './EventRegistrations.module.css'
import { RegistrationsList } from './RegistrationsList'
import { CenteredNotice } from '../CenteredNotice'

/** A composition of native Payload controls; the rows and the gate stay on the server. */
export function EventRegistrationsView({ data }: { data: EventRegistrationsData }) {
  const { counts, csvUrl, filter } = data

  // Counted across every filter, not this page: an event whose only signups
  // were withdrawn still has a history worth showing.
  if (counts.accepted + counts.pending + counts.withdrawn === 0) {
    return (
      <Gutter className={styles.registrations}>
        <NoRegistrationsYet data={data} />
      </Gutter>
    )
  }

  return (
    <Gutter className={styles.registrations}>
      <RegistrationsList data={data}>
        {/* The file holds the accepted rows alone, so it is offered beside
            them and not under a filter it would not match. */}
        {filter === 'accepted' && counts.accepted > 0 && (
          <Button
            buttonStyle="secondary"
            className={styles.csv}
            el="anchor"
            margin={false}
            size="medium"
            url={csvUrl}
          >
            Download (CSV)
          </Button>
        )}
      </RegistrationsList>
    </Gutter>
  )
}

/**
 * The whole tab for an event nobody has registered for yet: say so, and point
 * the manager at the one lever they hold — the listing itself, through the
 * open items of its Recommendations panel.
 */
function NoRegistrationsYet({ data }: { data: EventRegistrationsData }) {
  const { editUrl, recommendations } = data
  const open = recommendations?.checked ? recommendations.open : []
  return (
    <CenteredNotice icon={<CalendarIcon />} title="No registrations yet">
      <p>
        Nobody has registered for this event so far. Seekers choose a class from its listing, so a
        clear title, a full description and photos make the most difference to who signs up.
      </p>
      {recommendations && !recommendations.checked && <p>{recommendations.reason}</p>}
      {recommendations?.checked && open.length === 0 && (
        <p>
          This listing already follows every recommendation. New registrations will appear here as
          they arrive.
        </p>
      )}
      {open.length > 0 && (
        <>
          <p>These recommendations are still open on the listing:</p>
          <ul className={styles.recommendations}>
            {open.map((label) => (
              <li key={label}>{label}</li>
            ))}
          </ul>
        </>
      )}
      {(open.length > 0 || !recommendations?.checked) && (
        <Button buttonStyle="primary" el="link" margin={false} size="medium" url={editUrl}>
          {open.length > 0 ? 'Review recommendations' : 'Open the listing'}
        </Button>
      )}
    </CenteredNotice>
  )
}
