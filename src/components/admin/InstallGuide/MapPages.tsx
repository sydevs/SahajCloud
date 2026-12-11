'use client'

import { ExternalLinkIcon } from '@payloadcms/ui'
import React from 'react'

import { StackedTable } from '@/components/admin/helpers/stackedTable'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import {
  countingLanguagePages,
  languagePageCandidates,
  verifiedLanguagePages,
} from '@/lib/clients/languagePages'
import { normalizeMountPath } from '@/lib/clients/site'
import { splitMountKey } from '@/lib/clients/verification'
import { getLocaleLabel, isValidLocale, localeForLanguage } from '@/lib/locales'
import type { Client, ClientLanguagePageChoices, ClientLanguagePages } from '@/payload-types'

import styles from './InstallGuide.module.css'

/** One page a language row offers. */
interface PageOption {
  key: string
  mount: string
  note: 'setup' | 'unconfirmed' | null
}

/**
 * "Your map pages" (sydevs/SahajAtlasWeb#667): every page the map runs on, one row per language,
 * and which of a language's pages search engines are sent to.
 *
 * Nothing here is entered: a page is listed once the widget on it reports its language, and is
 * used once the overnight check has loaded it. Every language is alike, the setup page's own
 * included; that is the one with the setup page among its options. A pick stays stored while its
 * page is unconfirmed, and until it counts the setup page, or the first page confirmed, does
 * (`countingLanguagePages`). Renders nothing while the setup page is the only page.
 */
export function MapPages(props: {
  pages: ClientLanguagePages | null | undefined
  choices: ClientLanguagePageChoices | null | undefined
  site: Client['site'] | null
  language: string | null
  embedMetadata: EmbedMetadata | null
  onPick: (locale: string, mount: string) => void
}): React.ReactElement | null {
  const { pages, choices, site, language, embedMetadata, onPick } = props
  const verified = verifiedLanguagePages({ pages, site })
  const counting = countingLanguagePages({ pages, choices, site, primaryLanguage: language })
  const waiting = languagePageCandidates({ embedMetadata, site }).filter(
    (key) => !pages?.[key]?.verifiedAt,
  )
  if (verified.size === 0 && waiting.length === 0) return null

  const main = localeForLanguage(language)
  const options = new Map<string, PageOption[]>()
  const offer = (locale: string, option: PageOption) =>
    options.set(locale, [...(options.get(locale) ?? []), option])
  if (site?.domain && site.page) {
    offer(main, { key: `https://${site.domain}${site.page}`, mount: site.page, note: 'setup' })
  }
  for (const [locale, list] of verified) {
    for (const page of list) offer(locale, { key: page.key, mount: page.mount, note: null })
  }
  for (const key of waiting) {
    const locale = embedMetadata?.[key]?.locale
    const parts = splitMountKey(key)
    if (locale && parts) offer(locale, { key, mount: parts.mount, note: 'unconfirmed' })
  }

  const name = (code: string) => (isValidLocale(code) ? getLocaleLabel(code) : code)
  const locales = [...options.keys()].sort(
    (a, b) => Number(b === main) - Number(a === main) || name(a).localeCompare(name(b)),
  )
  /**
   * The mount the row shows as chosen: the stored pick, else the page counting now, else a lone
   * unconfirmed page, which counts once it is confirmed.
   */
  const chosen = (locale: string) =>
    choices?.[locale] ??
    counting.get(locale)?.mount ??
    (locale === main ? site?.page : undefined) ??
    (options.get(locale)!.length === 1 ? options.get(locale)![0].mount : undefined)

  return (
    <section className={styles.section}>
      <h3 className={styles.heading}>Your map pages</h3>
      <p className={styles.intro}>
        Every page on your site where the map runs, by language. Search engines are sent to the page
        you choose for each language, and to We Meditate’s map for languages you have no page in. A
        page shows up here once the map on it has loaded.
      </p>
      <div className={styles.appearanceTable}>
        <StackedTable
          appearance="condensed"
          columns={[
            {
              accessor: 'language',
              cells: locales.map((locale) => (
                <span key={locale}>
                  <span className={styles.milestoneLabel}>{name(locale)}</span>
                  {locale === main ? (
                    <span className={styles.milestoneNote}>Your site’s language</span>
                  ) : null}
                </span>
              )),
              heading: 'Language',
            },
            {
              accessor: 'pages',
              cells: locales.map((locale) => (
                <PageChoice
                  chosen={chosen(locale)}
                  key={locale}
                  locale={locale}
                  onPick={onPick}
                  options={options.get(locale)!}
                />
              )),
              heading: 'Page search engines get',
            },
          ]}
          rows={locales.map((locale) => ({ id: locale }))}
        />
      </div>
    </section>
  )
}

/** A language's pages as a radio group, a lone page included, so every row reads alike. */
function PageChoice(props: {
  locale: string
  options: PageOption[]
  chosen: string | null | undefined
  onPick: (locale: string, mount: string) => void
}): React.ReactElement {
  const { locale, options, chosen, onPick } = props
  const isChosen = (option: PageOption) =>
    chosen != null && normalizeMountPath(option.mount) === normalizeMountPath(chosen)

  return (
    <span className={styles.pageOptions} role="radiogroup">
      {options.map((option) => {
        const id = `map-page-${locale}-${option.key}`
        return (
          <span className={styles.pageOption} key={option.key}>
            <span
              className={['radio-input', isChosen(option) && 'radio-input--is-selected']
                .filter(Boolean)
                .join(' ')}
            >
              <input
                checked={isChosen(option)}
                id={id}
                name={`map-page-${locale}`}
                onChange={() => onPick(locale, option.mount)}
                type="radio"
              />
              <label className="radio-input__styled-radio" htmlFor={id} />
            </span>
            <PageAddress htmlFor={id} option={option} />
          </span>
        )
      })}
    </span>
  )
}

/** A page's address, a link to open it, and what is known about it. */
function PageAddress(props: { option: PageOption; htmlFor?: string }): React.ReactElement {
  const { option, htmlFor } = props
  const parts = splitMountKey(option.key)
  const address = parts ? `${parts.domain}${normalizeMountPath(parts.mount)}` : option.key
  return (
    <span>
      <label htmlFor={htmlFor}>{address}</label>
      {/* A key is the URL the widget reported, so only its scheme needs checking. */}
      {/^https?:\/\//.test(option.key) ? (
        <a
          aria-label={`Open ${address} in a new tab`}
          className={styles.openPage}
          href={option.key}
          rel="noreferrer"
          target="_blank"
        >
          <ExternalLinkIcon />
        </a>
      ) : null}
      {option.note === 'setup' ? (
        <span className={styles.milestoneNote}>The Atlas address you set up with</span>
      ) : option.note === 'unconfirmed' ? (
        <span className={styles.milestoneNote}>
          Found here. We’ll check it tonight before search engines see it.
        </span>
      ) : null}
    </span>
  )
}
