'use client'

import type { BannerContent } from '../model/installModel'

import React from 'react'

import InfoBanner from '@/components/admin/InfoBanner'
import type { InfoBannerAction } from '@/components/admin/InfoBanner/InfoBanner'

import styles from '../InstallGuide.module.css'

/**
 * What an install is saying right now, drawn the same way wherever it is shown — the Install tab
 * and the service's edit form (#1264).
 *
 * `installBanners` already decided the words and **how many** banners say them, so this adds only
 * what a table cannot carry: a node, and a href that depends on which page the reader is on. Both
 * props are serializable, because the edit form's copy of this is rendered by a server component.
 */
export function InstallBanners({
  banners,
  liveUrl,
  tabHref = '',
  exit,
}: {
  banners: BannerContent[]
  /** The verified page, for the one headline `linkLive` marks as naming it. */
  liveUrl?: string | null
  /** Where the Install tab is, for a surface holding none of its sections. `''` is the tab. */
  tabHref?: string
  /** A control for a banner with no section of its own, on a surface that is not the tab. */
  exit?: InfoBannerAction
}): React.ReactElement {
  return (
    <div className={styles.banners}>
      {banners.map((banner) => (
        <InfoBanner
          action={bannerAction(banner, tabHref, exit)}
          key={banner.title}
          title={
            banner.linkLive && liveUrl ? (
              <>
                Your atlas is live at{' '}
                <a href={liveUrl} rel="noreferrer" target="_blank">
                  {liveUrl.replace(/^https:\/\//, '')}
                </a>
              </>
            ) : (
              banner.title
            )
          }
          type={banner.type}
        >
          {banner.text}
        </InfoBanner>
      ))}
    </div>
  )
}

/**
 * The banner's own section wins over the surface's way out: a volunteer told the atlas has no
 * room wants the part of the tab that says what to do about it, not the top of the tab.
 */
function bannerAction(
  banner: BannerContent,
  tabHref: string,
  exit?: InfoBannerAction,
): InfoBannerAction | undefined {
  if (banner.anchor) {
    return { href: `${tabHref}#${banner.anchor.id}`, label: banner.anchor.label }
  }
  return exit
}
