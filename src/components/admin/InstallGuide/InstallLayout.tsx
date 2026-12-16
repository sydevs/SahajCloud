'use client'

import type { Appearance } from './AppearancePreview'
import type { BannerContent, Milestone } from './installModel'

import { Button } from '@payloadcms/ui'
import React from 'react'

import InfoBanner from '@/components/admin/InfoBanner'

import { AppearancePreview } from './AppearancePreview'
import { InstallBanners } from './InstallBanners'
import styles from './InstallGuide.module.css'
import { InstallProgress } from './InstallProgress'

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
              Every value below needs one.
            </InfoBanner>
          </div>
        ) : null}
        {children}
      </div>

      <aside className={styles.sidebar}>
        <h3 className={styles.heading}>Where this install stands</h3>
        <InstallProgress milestones={milestones} />
        {sidebar}
      </aside>
    </div>
  )
}

/** The last numbered section: the colours and logo in use, and where to change them. */
export function MakeItYours({
  appearance,
  editUrl,
  number,
}: {
  appearance: Appearance
  editUrl: string
  number: number
}): React.ReactElement {
  return (
    <section className={styles.section}>
      <h3 className={styles.heading}>{number}. Make it yours</h3>
      <p className={styles.intro}>
        This is how your map and the emails people get after registering look right now. Anything
        you haven’t chosen yet uses a default.
      </p>
      <AppearancePreview appearance={appearance} />
      <div>
        <Button buttonStyle="secondary" el="link" margin={false} url={editUrl}>
          Customize Atlas appearance
        </Button>
      </div>
    </section>
  )
}
