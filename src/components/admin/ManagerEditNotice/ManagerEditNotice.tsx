'use client'

import { useDocumentInfo, useModal } from '@payloadcms/ui'
import React from 'react'

import { HelpModal } from '@/components/admin/helpers/HelpModal'
import InfoBanner from '@/components/admin/InfoBanner'

const MODAL_SLUG = 'manager-edit-help'

/**
 * The head of a manager's page, for a reader who cannot save it: why the form is read-only, and
 * who to write to. `hasSavePermission` is Payload's own per-document `update` answer, so it
 * follows the rule in `accessPlugin` rather than restating it. Non-admins reach another manager
 * only through a document drawer: `managers` is hidden from them, and a hidden collection 404s.
 */
function ManagerEditNotice(): React.ReactElement | null {
  const { id, hasSavePermission } = useDocumentInfo()
  // "Contact support" opens the same form as the header's "Need help?", which
  // works with no mail app on the device.
  const { openModal } = useModal()
  if (!id || hasSavePermission) return null

  return (
    <>
      <InfoBanner
        action={{ label: 'Contact support', onClick: () => openModal(MODAL_SLUG) }}
        title="You can’t edit this manager"
        type="warning"
      >
        An admin, or the manager themself, can make this change.
      </InfoBanner>
      <HelpModal slug={MODAL_SLUG} />
    </>
  )
}

export default ManagerEditNotice
