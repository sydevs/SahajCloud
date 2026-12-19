'use client'

import type { BannerContent } from '../model/banners'
import type { Notice, TrackId } from '../steps/trackMeta'

import React from 'react'

import InfoBanner from '@/components/admin/InfoBanner'

import styles from '../InstallGuide.module.css'
import { InstallBanners } from '../status/InstallBanners'

/** One part of the tab. Numbered, unless it is a problem to fix rather than a step. */
export function Section({
  children,
  heading,
  id,
  intro,
  number,
}: {
  children: React.ReactNode
  heading: React.ReactNode
  id?: string
  intro?: React.ReactNode
  number?: number
}) {
  return (
    <section className={styles.section} id={id}>
      <h3 className={styles.heading}>
        {number === undefined ? null : `${number}. `}
        {heading}
      </h3>
      {intro ? <p className={styles.intro}>{intro}</p> : null}
      {children}
    </section>
  )
}

/** What a press of a Check button found. */
export function ResultBanner({ banner }: { banner: BannerContent }) {
  return (
    <div className={styles.result} role="status">
      <InstallBanners banners={[banner]} />
    </div>
  )
}

/** A step's or a track's notice, with a button where it offers another track. */
export function NoticeBanner({
  notice,
  onSwitch,
}: {
  notice: Notice
  onSwitch?: (to: TrackId) => void
}) {
  const { action } = notice
  return (
    <InfoBanner
      action={
        action && onSwitch ? { label: action.label, onClick: () => onSwitch(action.to) } : undefined
      }
      title={notice.title}
      type={notice.tone ?? 'default'}
    >
      {notice.text}
    </InfoBanner>
  )
}

/**
 * Step text, with the two marks a step may carry: `**bold**` for a button the
 * volunteer has to find, and `` `code` `` for a name a developer types.
 */
export function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) =>
        part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
          <strong key={index}>{part.slice(2, -2)}</strong>
        ) : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
          <code className={styles.inlineMark} key={index}>
            {part.slice(1, -1)}
          </code>
        ) : (
          part
        ),
      )}
    </>
  )
}
