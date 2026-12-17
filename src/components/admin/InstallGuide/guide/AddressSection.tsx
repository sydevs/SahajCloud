'use client'

import type { Install } from './useInstall'
import type { RegionStanding } from '../model/installModel'
import type { PlatformId } from '../steps/steps'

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
}: {
  install: Install
  languageOptions: Array<{ label: string; value: string }>
  number: number
  region: RegionStanding
}) {
  const { activeTrack, address, language, model } = install
  if (!activeTrack) return null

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
              description={address.problem ?? addressHelp(activeTrack.platform)}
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
      {activeTrack.languageHelp ? (
        <div className={styles.urlField}>
          <SelectInput
            description={activeTrack.languageHelp}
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
              description={regionHelp(region, activeTrack.classAddresses !== false)}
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
function regionHelp(region: RegionStanding, classAddresses: boolean): string {
  const { name, heldBy } = region
  const opens = `The map opens on ${name ?? 'the whole world'}`
  const links =
    name === null || !classAddresses
      ? ''
      : heldBy
        ? `. Atlas links for ${name} lead to ${heldBy}`
        : `, and atlas links for ${name} lead to your site once it is confirmed`
  return `${opens}${links}. Only an admin can change this.`
}

/** What the address field asks for before anything is typed. */
function addressHelp(platform: PlatformId): string {
  if (platform === 'wix' || platform === 'squarespace') {
    return 'Choose the address your atlas page will have: your domain, then one lowercase word. You will create the page in step 3.'
  }
  if (platform === 'wordpress') {
    return 'Choose the address your atlas page will have. The plugin creates the page for you in step 3.'
  }
  return 'Open the page where the map should appear, and copy its address from your browser’s address bar. No page yet? Type the address it will have.'
}
