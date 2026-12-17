'use client'

import type { Install } from './useInstall'
import type { PlatformId, TrackId } from '../steps/steps'

import { FieldDescription } from '@payloadcms/ui'
import React from 'react'

import { ToggleGroup } from '@/components/admin/ToggleGroupField/ToggleGroup'

import styles from '../InstallGuide.module.css'
import { SaveState, Section } from './parts'
import { NoticeBanner } from './StepCard'
import {
  PLATFORM_LABELS,
  PLATFORM_RECOGNISE,
  SITE_PLATFORMS,
  TRACK_META,
  TRACKS_BY_PLATFORM,
} from '../steps/steps'

/** What the map goes into: the kind of site and its version, or what an app is written in. */
export function PlatformSection({ install, number }: { install: Install; number: number }) {
  const { activeTrack, hasPage, platform, track } = install
  const tracks = platform ? TRACKS_BY_PLATFORM[platform] : []
  const question = hasPage ? 'What kind of site is it?' : 'What is your app written in?'

  return (
    <Section
      heading={
        <>
          {question} <SaveState state={install.saveState} />
        </>
      }
      number={number}
    >
      {hasPage ? (
        <>
          <div className={styles.choice}>
            <ToggleGroup
              aria-label={question}
              onChange={(next) => install.choosePlatform(next as PlatformId)}
              options={SITE_PLATFORMS.map((id) => ({ label: PLATFORM_LABELS[id], value: id }))}
              value={platform ?? ''}
            />
          </div>
          <FieldDescription
            description={
              platform
                ? PLATFORM_RECOGNISE[platform]
                : 'Choose how your site is built. A mobile app needs its own entry in Websites / Apps, which an admin can add.'
            }
            path="platform"
          />
        </>
      ) : null}

      {tracks.length > 1 ? (
        <>
          <div className={styles.choice}>
            <ToggleGroup
              aria-label={hasPage ? 'Which version?' : question}
              onChange={(next) => install.setTrack(next as TrackId)}
              options={tracks.map((id) => ({ label: TRACK_META[id].label, value: id }))}
              value={track ?? ''}
            />
          </div>
          <FieldDescription
            description={
              activeTrack?.recognise ?? (hasPage ? 'Which version is it?' : PLATFORM_RECOGNISE.app)
            }
            path="track"
          />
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
