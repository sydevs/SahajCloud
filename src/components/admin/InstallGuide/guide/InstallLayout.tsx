'use client'

import type { BannerContent } from '../model/banners'
import type { Milestone } from '../model/milestones'

import React from 'react'

import InfoBanner from '@/components/admin/InfoBanner'

import styles from '../InstallGuide.module.css'
import { InstallBanners } from '../status/InstallBanners'
import { InstallProgress } from '../status/InstallProgress'

/** The Install tab's frame, the same for a website and an app: banners, steps, and the status. */
export function InstallLayout({
  apiKey,
  banners,
  children,
  editUrl,
  liveUrl,
  milestones,
  sidebar,
}: {
  apiKey: string | null
  banners: BannerContent[]
  children: React.ReactNode
  editUrl: string
  liveUrl?: string | null
  milestones: Milestone[]
  /** What goes under the status table. */
  sidebar: React.ReactNode
}): React.ReactElement {
  return (
    <div className={styles.layout}>
      <div className={styles.main}>
        <InstallBanners banners={banners} liveUrl={liveUrl} />
        {apiKey === null ? (
          <div className={styles.banners}>
            <InfoBanner
              action={{ href: editUrl, label: 'Generate one on the Edit tab' }}
              title="No API key yet"
              type="error"
            >
              The steps below need one.
            </InfoBanner>
          </div>
        ) : null}
        {children}
      </div>

      <aside className={styles.sidebar}>
        <h3 className={styles.heading}>Progress</h3>
        <InstallProgress milestones={milestones} />
        {sidebar}
      </aside>
    </div>
  )
}
