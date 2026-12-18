import type { UIFieldServerComponent } from 'payload'

import { formatAdminURL } from 'payload/shared'
import React from 'react'

import { SummaryCard } from '@/components/admin/SummaryCard'
import { primaryPageUrl } from '@/lib/clients/site'

import { loadInstallRecord } from './installRecord'
import { InstallProgressBar } from './status/InstallProgress'

/**
 * Where this website's or app's atlas lives, read-only: the Install tab owns all of it, so this
 * links there. A server component, because `site` is `admin.disabled` and so out of the form state
 * a client component would read.
 */
const InstallSummary: UIFieldServerComponent = async ({ data, payload, req }) => {
  const id = (data as { id?: unknown } | undefined)?.id
  if (typeof id !== 'number') return null

  const record = await loadInstallRecord(req, id)
  if (!record) return null
  const { client, owned, region, milestones } = record
  const installUrl = formatAdminURL({
    adminRoute: payload.config.routes.admin,
    path: `/collections/clients/${id}/install`,
  })

  return (
    <SummaryCard
      items={[
        ...(client.type === 'website'
          ? [{ label: 'Embed location', value: primaryPageUrl(client.site) ?? 'Not set yet' }]
          : []),
        {
          label: 'Region',
          value: `${region.name ?? 'Worldwide'}${
            owned
              ? region.name === null
                ? ' — this website is the official site for classes in regions without one of their own'
                : ' — this website is the official site for its classes'
              : ''
          }`,
        },
      ]}
      link={{ href: installUrl, label: 'Open the Install tab' }}
    >
      <InstallProgressBar milestones={milestones} />
    </SummaryCard>
  )
}

export default InstallSummary
