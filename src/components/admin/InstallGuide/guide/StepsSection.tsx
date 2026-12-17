'use client'

import type { Install } from './useInstall'
import type { Step } from '../steps/steps'

import React from 'react'

import styles from '../InstallGuide.module.css'
import { MapPages } from './MapPages'
import { CheckButton, ResultBanner, Section } from './parts'
import { NoticeBanner, StepBody, StepCard } from './StepCard'
import { sectionConfirmed } from '../model/installModel'

/** The steps that put the map on the site or in the app. */
export function InstallSection({
  install,
  number,
  regionName,
}: {
  install: Install
  number: number
  regionName: string | null
}) {
  const { activeTrack, hasPage } = install
  if (!activeTrack) return null
  const { requires, steps } = activeTrack

  return (
    <Section
      heading={hasPage ? 'Get the atlas on your site' : 'Add the atlas to your app'}
      intro={
        hasPage
          ? null
          : `For your app’s developer. This adds one screen with the map, which opens on ${regionName ?? 'the whole world'}.`
      }
      number={number}
    >
      {requires ? <NoticeBanner notice={requires} onSwitch={install.switchTo} /> : null}
      <ol className={styles.steps}>
        {steps.map((step, index) => (
          <InstallStep
            install={install}
            key={step.id}
            // A lone step carries no number.
            number={steps.length === 1 ? null : index + 1}
            step={step}
          />
        ))}
      </ol>
      {hasPage ? <SectionCheck from="section3" install={install} steps={steps} /> : null}
    </Section>
  )
}

/** What comes once the atlas works. Its steps are in no order, so they carry no number. */
export function FollowOnSection({ install, number }: { install: Install; number: number }) {
  const { model } = install
  const more = install.activeTrack?.more
  if (!more) return null

  return (
    <Section heading={more.title} intro={more.intro} number={number}>
      <ol className={styles.steps}>
        {more.steps.map((step) => (
          <InstallStep
            install={install}
            key={step.id}
            number={null}
            quiet={Boolean(more.optional)}
            step={step}
          />
        ))}
        {model.mapPages.length > 0 ? (
          <StepCard
            id="map-pages"
            status={{ messages: [], state: model.mapPagesVerdict.state }}
            title="Your map pages"
          >
            {/* No list of problems under the table: its Status column already names each. */}
            <MapPages
              onPick={install.pickPage}
              onRemove={install.removePage}
              rows={model.mapPages}
            />
          </StepCard>
        ) : null}
      </ol>
      <SectionCheck
        from="section4"
        install={install}
        // Nothing in an optional section is checked, so its button has nothing to find.
        steps={more.optional ? [] : more.steps}
      />
    </Section>
  )
}

function InstallStep({
  install,
  number,
  quiet = false,
  step,
}: {
  install: Install
  number: number | null
  quiet?: boolean
  step: Step
}) {
  const status = install.model.stepStatus[step.id]
  return (
    <StepCard
      id={step.id}
      quiet={quiet}
      status={status}
      title={number === null ? step.title : `${number}. ${step.title}`}
      unobservable={step.unobservable}
    >
      <StepBody
        height={install.embedHeight}
        onSwitch={install.switchTo}
        status={status}
        step={step}
      />
    </StepCard>
  )
}

/** A section's Check button, until every step in it is confirmed, and what a press of it found. */
function SectionCheck({
  from,
  install,
  steps,
}: {
  from: 'section3' | 'section4'
  install: Install
  steps: Step[]
}) {
  const { busy, model, recheck, result } = install
  return (
    <>
      {sectionConfirmed(steps, model.stepStatus) ? null : (
        <CheckButton busy={busy} onClick={() => void recheck(from)} />
      )}
      {result?.from === from ? <ResultBanner banner={result.banner} /> : null}
    </>
  )
}
