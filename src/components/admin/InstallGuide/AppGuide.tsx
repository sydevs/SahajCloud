'use client'

import type { AppTrack } from './appSteps'
import type { BannerContent, Milestone, StepStatus } from './installModel'

import { Button } from '@payloadcms/ui'
import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

import { ToggleGroup } from '@/components/admin/ToggleGroupField/ToggleGroup'
import type { Appearance } from '@/lib/clients/appearance'

import { APP_TRACKS, appSteps } from './appSteps'
import styles from './InstallGuide.module.css'
import { InstallLayout, MakeItYours } from './InstallLayout'
import { StepBody, StepCard } from './StepCard'

/**
 * The Install tab of a mobile app: how a developer opens the atlas in their app.
 *
 * Nothing can be checked from here, since an app has no page we can load. The status is what the
 * map itself reported, and Refresh reads it again.
 */
export function AppGuide({
  apiKey,
  appearance,
  banners,
  editUrl,
  milestones,
  regionName,
  widgetUrl,
}: {
  apiKey: string | null
  appearance: Appearance
  banners: BannerContent[]
  editUrl: string
  milestones: Milestone[]
  regionName: string | null
  widgetUrl: string
}): React.ReactElement {
  const router = useRouter()
  const [track, setTrack] = useState<AppTrack>('react-native')
  const opened = milestones.some(({ id, state }) => id === 'opened' && state === 'done')
  const status: StepStatus = { messages: [], state: opened ? 'pass' : 'unknown' }

  return (
    <InstallLayout
      apiKey={apiKey}
      banners={banners}
      editUrl={editUrl}
      milestones={milestones}
      sidebar={
        <Button buttonStyle="secondary" margin={false} onClick={() => router.refresh()}>
          Refresh
        </Button>
      }
    >
      <section className={styles.section}>
        <h3 className={styles.heading}>1. What is your app written in?</h3>
        <div className={styles.choice}>
          <ToggleGroup
            aria-label="What is your app written in?"
            onChange={(next) => setTrack(next as AppTrack)}
            options={Object.entries(APP_TRACKS).map(([value, { label }]) => ({ label, value }))}
            value={track}
          />
        </div>
      </section>

      <section className={styles.section}>
        <h3 className={styles.heading}>2. Add the atlas to your app</h3>
        <p className={styles.intro}>
          For your app’s developer. This adds one screen with the map, which opens on{' '}
          {regionName ?? 'the whole world'}.
        </p>
        <ol className={styles.steps}>
          {appSteps(track, { apiKey: apiKey ?? 'YOUR-API-KEY', widgetUrl }).map((step, index) => (
            <StepCard
              id={step.id}
              key={`${track}-${step.id}`}
              status={step.unobservable ? undefined : status}
              title={`${index + 1}. ${step.title}`}
              unobservable={step.unobservable}
            >
              <StepBody step={step} />
            </StepCard>
          ))}
        </ol>
      </section>

      <MakeItYours appearance={appearance} editUrl={editUrl} number={3} />
    </InstallLayout>
  )
}
