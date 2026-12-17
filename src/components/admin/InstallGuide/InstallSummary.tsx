import type { UIFieldServerComponent } from 'payload'

import { formatAdminURL } from 'payload/shared'
import React from 'react'

import { SummaryCard } from '@/components/admin/SummaryCard'
import { primaryPageUrl } from '@/lib/clients/site'

import { InstallProgressBar } from './InstallProgress'
import { loadInstallRecord } from './installRecord'

/**
 * Where this service's atlas lives, read-only, at the top of the Atlas tab. The
 * Install tab owns all of it, so this shows the answer and links there rather than
 * offering a second place to change it. A server component, so it reads the row
 * itself: `site` is `admin.disabled`, which keeps it out of form state.
 */
const InstallSummary: UIFieldServerComponent = async ({ data, payload, req }) => {
  const id = (data as { id?: unknown } | undefined)?.id
  if (typeof id !== 'number') return null

  const record = await loadInstallRecord(req, id)
  if (!record) return null
  const { client, owned, regionName, milestones } = record
  const installUrl = formatAdminURL({
    adminRoute: payload.config.routes.admin,
    path: `/collections/clients/${id}/install`,
  })

  return (
    <SummaryCard
      items={[
        { label: 'Embed location', value: primaryPageUrl(client.site) ?? 'Not set yet' },
        {
          label: 'Region',
          value: `${regionName ?? 'Worldwide'}${
            owned
              ? regionName === null
                ? ' — classes in regions without a site of their own are linked to your website'
                : ' — all classes in this region are linked to your website'
              : ''
          }`,
        },
      ]}
      link={{ href: installUrl, label: 'Change these on the Install tab' }}
    >
      <InstallProgressBar milestones={milestones} />
    </SummaryCard>
  )
}

export default InstallSummary
