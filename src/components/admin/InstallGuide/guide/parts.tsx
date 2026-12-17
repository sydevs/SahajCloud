'use client'

import type { SaveStatus } from './useSiteSave'
import type { BannerContent } from '../model/installModel'

import { Button } from '@payloadcms/ui'
import React from 'react'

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

/** A quiet word beside a heading, saying whether the last change was kept. */
export function SaveState({ state }: { state: SaveStatus }) {
  if (state === 'idle') return null
  return (
    <span className={state === 'error' ? styles.saveError : styles.saveState}>
      {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : 'Could not save'}
    </span>
  )
}

/** A section's own Check button, the primary action at its foot. */
export function CheckButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <div className={styles.checkRow}>
      <Button buttonStyle="primary" disabled={busy} margin={false} onClick={onClick} size="large">
        {busy ? 'Checking…' : 'Check my site'}
      </Button>
    </div>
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
