'use client'

import { Button } from '@payloadcms/ui'
import React from 'react'

import type { Appearance } from '@/lib/clients/appearance'

import { AddressSection } from './AddressSection'
import { InstallLayout } from './InstallLayout'
import { MakeItYours } from './MakeItYours'
import { ResultBanner } from './parts'
import { PlatformSection } from './PlatformSection'
import { SizingSection } from './SizingSection'
import { FollowOnSection, InstallSection } from './StepsSection'
import { type InstallGuideProps as InstallProps, useInstall } from './useInstall'
import { installBanners } from '../model/installModel'

interface InstallGuideProps extends InstallProps {
  /** This client's Edit view, where its API key is generated and its branding set. */
  editUrl: string
  languageOptions: Array<{ label: string; value: string }>
  /** What "Make it yours" previews, as stored — `null` where nothing is set. */
  appearance: Appearance
}

/**
 * The Install tab: how one volunteer gets the atlas onto their own site, or a developer into their
 * app (#1055).
 *
 * **There is no Verify step, on purpose.** Every check this tab can run, it runs
 * by itself: the address is validated as it is typed, and the moment the widget
 * reports itself from the chosen page the tab confirms the embed, claims the
 * region's canonical URLs if nobody else holds them, and runs the SEO checks.
 * A button to remember is a button somebody does not press, and the failure that
 * follows — a site that looks installed and is unindexable — is invisible to the
 * person who caused it. The Check buttons only bring that forward.
 *
 * **Each section waits for the one before it.** Nothing is chosen for the
 * volunteer, so the steps never show for a platform they did not pick, and
 * step 4 waits until the atlas is detected and confirmed: it builds on a working
 * map, and on Wix it starts by renaming the page step 3 made.
 *
 * **Everything it knows comes off the client's own record**, re-read on a
 * timer, and every choice made here is saved back to it as it is made
 * (`useInstall`): the kind of site, the address, the map's height and the
 * site's language. Reopening the tab picks up where it was left. The edit form
 * never carries those fields (`admin.disabled` on `Clients.site`), so saving
 * the form cannot write back an older copy.
 */

export function InstallGuide(props: InstallGuideProps): React.ReactElement {
  const { apiKey, appearance, editUrl, languageOptions, region } = props
  const install = useInstall(props)
  const { activeTrack, busy, hasPage, model, ready, result, working } = install

  // In the order they show, which is where each one's number comes from.
  const shown = [
    'platform',
    ...(hasPage && activeTrack ? ['address'] : []),
    ...(ready ? ['install'] : []),
    ...(ready && working && activeTrack?.more ? ['follow-on'] : []),
    ...(ready ? ['appearance'] : []),
  ]
  const numberOf = (section: string) => shown.indexOf(section) + 1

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
      <PlatformSection install={install} number={numberOf('platform')} />
      {shown.includes('address') ? (
        <AddressSection
          install={install}
          languageOptions={languageOptions}
          number={numberOf('address')}
          region={region}
        />
      ) : null}
      {shown.includes('install') ? (
        <InstallSection install={install} number={numberOf('install')} regionName={region.name} />
      ) : null}
      {shown.includes('follow-on') ? (
        <FollowOnSection install={install} number={numberOf('follow-on')} />
      ) : null}
      {shown.includes('appearance') ? (
        <MakeItYours appearance={appearance} editUrl={editUrl} number={numberOf('appearance')} />
      ) : null}
      {/* Last, and unnumbered: a problem to fix rather than a step in the install. */}
      {model.problems.includes('room') ? <SizingSection /> : null}
    </InstallLayout>
  )
}
