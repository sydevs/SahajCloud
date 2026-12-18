import type { RegistrationListData } from '../../EventRegistrations/data'

import { CalendarIcon } from '@payloadcms/ui'

import { CenteredNotice } from '../../CenteredNotice'
import { RegistrationsList } from '../../EventRegistrations/RegistrationsList'

/**
 * A home's Registrations section: every event the reader runs, newest first.
 * `null` is a reader who runs none.
 */
export function RegistrationsSection({ data }: { data: null | RegistrationListData }) {
  if (!data || data.counts.accepted + data.counts.pending + data.counts.withdrawn === 0) {
    return (
      <CenteredNotice icon={<CalendarIcon />} title="No registrations yet">
        <p>When someone registers for one of your events, they will appear here.</p>
      </CenteredNotice>
    )
  }
  return <RegistrationsList data={data} showEvent />
}
