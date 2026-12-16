import type { UIFieldServerComponent } from 'payload'

import { formatAdminURL } from 'payload/shared'
import React from 'react'

import { SummaryCard } from '@/components/admin/SummaryCard'
import { primaryPageUrl } from '@/lib/clients/site'

import { InstallProgressBar } from './InstallProgress'
import { loadInstallRecord } from './installRecord'

/**
 * Where this website's or app's atlas lives, read-only, at the top of the Atlas tab.
 *
 * The Install tab owns all of it — the address, the region's meaning, how far
 * the install has got — so this shows the answer and links there, rather than
 * offering a second place to change it. A server component, so it reads the row
 * itself: `site` is `admin.disabled`, which keeps it out of the form state a
 * client component would read.
 */
const InstallSummary: UIFieldServerComponent = async ({ data, payload, req }) => {
  const id = (data as { id?: unknown } | undefined)?.id
  if (typeof id !== 'number') return null

  const record = await loadInstallRecord(req, id)
  if (!record) return null
  const { client, owned, region, milestones } = record
  const app = client.type === 'app'
  const installUrl = formatAdminURL({
    adminRoute: payload.config.routes.admin,
    path: `/collections/clients/${id}/install`,
  })

  return (
    <SummaryCard
      items={[
        ...(app
          ? []
          : [{ label: 'Embed location', value: primaryPageUrl(client.site) ?? 'Not set yet' }]),
        {
          label: 'Region',
          value: `${region.name ?? 'Worldwide'}${
            owned
              ? region.name === null
                ? ' — classes in regions without a site of their own are linked to your website'
                : ' — all classes in this region are linked to your website'
              : ''
          }`,
        },
      ]}
      link={{
        href: installUrl,
        label: app ? 'Open the Install tab' : 'Change these on the Install tab',
      }}
    >
      <InstallProgressBar milestones={milestones} />
    </SummaryCard>
  )
}

export default InstallSummary
