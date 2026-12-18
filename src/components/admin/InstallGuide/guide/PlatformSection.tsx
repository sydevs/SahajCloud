'use client'

import type { Install } from './useInstall'
import type { SitePlatformId, TrackId } from '../steps/trackMeta'

import { FieldDescription } from '@payloadcms/ui'
import React from 'react'

import { ToggleGroup } from '@/components/admin/ToggleGroupField/ToggleGroup'

import styles from '../InstallGuide.module.css'
import { NoticeBanner, Section } from './parts'
import {
  PLATFORM_LABELS,
  PLATFORM_RECOGNISE,
  SITE_PLATFORMS,
  TRACK_META,
  TRACKS_BY_PLATFORM,
} from '../steps/trackMeta'

/** What the map goes into: the kind of site and its version, or what an app is written in. */
export function PlatformSection({ install, number }: { install: Install; number: number }) {
  const { activeTrack, hasPage, platform, track } = install
  const tracks = platform ? TRACKS_BY_PLATFORM[platform] : []
  const { platformQuestion: question, versionQuestion } = install.wording

  return (
    <Section
      heading={
        <>
          {question}{' '}
          {install.saveState === 'idle' ? null : (
            <span
              className={install.saveState === 'error' ? styles.saveError : styles.saveState}
            >
              {install.saveState === 'saving'
                ? 'Saving…'
                : install.saveState === 'saved'
                  ? 'Saved'
                  : 'Could not save'}
            </span>
          )}
        </>
      }
      number={number}
    >
      {hasPage ? (
        <>
          <div className={styles.choice}>
            <ToggleGroup
              aria-label={question}
              onChange={(next) => install.choosePlatform(next as SitePlatformId)}
              options={SITE_PLATFORMS.map((id) => ({ label: PLATFORM_LABELS[id], value: id }))}
              value={platform ?? ''}
            />
          </div>
          {platform ? (
            <FieldDescription description={PLATFORM_RECOGNISE[platform]} path="platform" />
          ) : null}
        </>
      ) : null}

      {tracks.length > 1 ? (
        <>
          <div className={styles.choice}>
            <ToggleGroup
              aria-label={versionQuestion}
              onChange={(next) => install.setTrack(next as TrackId)}
              options={tracks.map((id) => ({ label: TRACK_META[id].label, value: id }))}
              value={track ?? ''}
            />
          </div>
          {hasPage ? (
            <FieldDescription
              description={activeTrack?.recognise ?? 'Which version is it?'}
              path="track"
            />
          ) : null}
        </>
      ) : null}

      {activeTrack?.caveat ? (
        <div className={styles.banners}>
          <NoticeBanner
            notice={{ ...activeTrack.caveat, tone: 'warning' }}
            onSwitch={install.switchTo}
          />
        </div>
      ) : null}
    </Section>
  )
}
