'use client'

import { Button } from '@payloadcms/ui'
import React from 'react'

import { AddressSection } from './AddressSection'
import { InstallLayout } from './InstallLayout'
import { MakeItYours } from './MakeItYours'
import { ResultBanner } from './parts'
import { PlatformSection } from './PlatformSection'
import { SizingSection } from './SizingSection'
import { FollowOnSection, InstallSection } from './StepsSection'
import { type InstallGuideProps, useInstall } from './useInstall'
import { installBanners } from '../model/banners'

/**
 * The Install tab: how one volunteer gets the atlas onto their own site, or a developer into their
 * app (#1055). **There is no Verify step, on purpose**: a report from the chosen page confirms the
 * embed and claims a free region, because a button to remember is a button somebody does not press.
 * **Each section waits for the one before it**, as step 4 builds on a confirmed map.
 */

export function InstallGuide(props: InstallGuideProps): React.ReactElement {
  const { apiKey, appearance, editUrl, languageOptions, region, regionLinks } = props
  const install = useInstall(props)
  const { activeTrack, busy, hasPage, model, ready, result, working } = install

  // Sections are numbered as they render, top to bottom, so a hidden one takes no number.
  let shown = 0
  const next = () => ++shown

  return (
    <InstallLayout
      apiKey={apiKey}
      banners={installBanners(model)}
      editUrl={editUrl}
      liveUrl={install.liveUrl}
      milestones={install.milestones}
      sidebar={
        hasPage ? (
          <>
            <Button
              buttonStyle="secondary"
              disabled={busy}
              margin={false}
              onClick={() => void install.recheck('sidebar')}
            >
              {busy ? 'Checking…' : 'Check again'}
            </Button>
            {result?.from === 'sidebar' ? <ResultBanner banner={result.banner} /> : null}
          </>
        ) : null
      }
    >
      <PlatformSection install={install} number={next()} />
      {hasPage && activeTrack ? (
        <AddressSection
          install={install}
          languageOptions={languageOptions}
          number={next()}
          region={region}
          regionLinks={regionLinks}
          track={activeTrack}
        />
      ) : null}
      {ready && activeTrack ? (
        <InstallSection
          install={install}
          number={next()}
          regionName={region.name}
          track={activeTrack}
        />
      ) : null}
      {ready && working && activeTrack?.more ? (
        <FollowOnSection install={install} more={activeTrack.more} number={next()} />
      ) : null}
      {ready ? (
        <MakeItYours appearance={appearance} editUrl={editUrl} number={next()} />
      ) : null}
      {/* Last, and unnumbered: a problem to fix rather than a step in the install. */}
      {model.problems.includes('room') ? <SizingSection /> : null}
    </InstallLayout>
  )
}
