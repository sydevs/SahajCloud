import type { UIFieldServerComponent } from 'payload'

import { formatAdminURL } from 'payload/shared'
import React from 'react'

import { InstallBanners } from './InstallBanners'
import { installBanners, installNeedsAttention } from './installModel'
import { loadInstallRecord } from './installRecord'

/**
 * What the Install tab is saying, at the top of a service's edit form — the same banners, in the
 * same words, because embedding the atlas is the one thing a volunteer has to get right and the
 * edit form is where they spend their time (#1264).
 *
 * A `ui` field, so it shows on the edit view alone; on the create screen there is no row yet, and
 * nothing to install. It goes once the install is live with nothing standing, which is
 * `installNeedsAttention` — so this banner and the tab's own cannot disagree about whether
 * anything is wrong.
 */
const InstallBanner: UIFieldServerComponent = async ({ data, payload, req }) => {
  const id = (data as { id?: unknown } | undefined)?.id
  if (typeof id !== 'number') return null

  const record = await loadInstallRecord(req, id)
  if (!record?.atlas || !installNeedsAttention(record.model)) return null

  const installUrl = formatAdminURL({
    adminRoute: payload.config.routes.admin,
    path: `/collections/clients/${id}/install`,
  })
  return (
    <InstallBanners
      banners={installBanners(record.model)}
      exit={{ href: installUrl, label: 'Open the Install tab' }}
      tabHref={installUrl}
    />
  )
}

export default InstallBanner
