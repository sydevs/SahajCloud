'use client'

import type { Install } from './useInstall'
import type { RegionStanding } from '../model/milestones'
import type { PlatformId, Track } from '../steps/trackMeta'

import { FieldDescription, FieldError, SelectInput, TextInput } from '@payloadcms/ui'
import React from 'react'

import styles from '../InstallGuide.module.css'
import { Section } from './parts'
import { NoticeBanner } from './StepCard'

/** Which page the map lives on, with the language and the region that come with it. */
export function AddressSection({
  install,
  languageOptions,
  number,
  region,
  track,
}: {
  install: Install
  languageOptions: Array<{ label: string; value: string }>
  number: number
  region: RegionStanding
  track: Track
}) {
  const { address, language, model } = install

  return (
    <Section heading="Where should the atlas live?" number={number}>
      {/* Not a control: it saves when focus leaves the group, and the
                input inside it is what a keyboard reaches. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
      <div className={styles.urlField} onBlur={address.onBlur}>
        <TextInput
          // Payload's error tooltip truncates a sentence, so the whole
          // message goes in the description and the tooltip stays short.
          Description={
            <FieldDescription
              className={address.problem ? styles.problem : undefined}
              description={address.problem ?? addressHelp(track.platform)}
              path="atlasUrl"
            />
          }
          Error={
            address.problem ? <FieldError message="Check this address" showError /> : undefined
          }
          label="Atlas address"
          onChange={(event: React.ChangeEvent<HTMLInputElement>) =>
            address.onChange(event.target.value)
          }
          path="atlasUrl"
          placeholder="https://yoursite.org/classes"
          showError={address.problem !== null}
          value={address.input}
        />
      </div>
      {track.languageHelp ? (
        <div className={styles.urlField}>
          <SelectInput
            description={track.languageHelp}
            Error={
              model.languageProblem ? (
                <FieldError message={model.languageProblem} showError />
              ) : undefined
            }
            label="Language of your site"
            name="language"
            onChange={(option) =>
              language.onChange((option as { value?: string } | null)?.value ?? null)
            }
            options={languageOptions}
            path="language"
            showError={Boolean(model.languageProblem)}
            value={language.value ?? ''}
          />
        </div>
      ) : null}
      <div className={styles.urlField}>
        <TextInput
          Description={
            <FieldDescription
              description={regionHelp(region, track.classAddresses, install.owned)}
              path="region"
            />
          }
          label="Region"
          path="region"
          readOnly
          value={region.name ?? 'Worldwide'}
        />
      </div>
      {address.hints.length > 0 ? (
        <div className={styles.banners}>
          {address.hints.map((hint) => (
            <NoticeBanner key={hint.title} notice={hint} onSwitch={install.switchTo} />
          ))}
        </div>
      ) : null}
    </Section>
  )
}

/** What the read-only region means for this site. */
function regionHelp(region: RegionStanding, classAddresses: boolean, owned: boolean): string {
  const { name, heldBy } = region
  const opens = `The map starts on ${name ?? 'the whole world'}`
  const links =
    name === null || !classAddresses
      ? ''
      : owned
        ? '. Your site is the official site for its classes'
        : heldBy
          ? `. ${heldBy} is the official site for its classes`
          : `, and your site becomes the official site for its classes once its map is working`
  return `${opens}${links}. An admin can change this.`
}

/** What the address field asks for before anything is typed. */
function addressHelp(platform: PlatformId): string {
  if (platform === 'wix' || platform === 'squarespace') {
    return 'Your domain, then one lowercase word. You create the page in step 3.'
  }
  if (platform === 'wordpress') {
    return 'The plugin creates this page in step 3.'
  }
  return 'The page where the map should appear. It does not need to exist yet.'
}
