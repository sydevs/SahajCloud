'use client'

import { SelectInput } from '@payloadcms/ui'
import React from 'react'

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

/**
 * "Pages in other languages" (sydevs/SahajAtlasWeb#667): the map pages a site publishes beside
 * its primary one, as the nightly check found them, and which one counts per language.
 *
 * Nothing here is entered: a page is listed once the widget on it reports its language, and
 * counts once the overnight check has loaded it. The maintainer only picks, where a language has
 * several, and until they do the first page verified in it counts. Renders nothing until a page
 * in another language has reported.
 */
export function LanguagePages(props: {
  pages: ClientLanguagePages | null | undefined
  choices: ClientLanguagePageChoices | null | undefined
  site: Client['site'] | null
  language: string | null
  embedMetadata: EmbedMetadata | null
  onPick: (locale: string, mount: string) => void
}): React.ReactElement | null {
  const { pages, choices, site, language, embedMetadata, onPick } = props
  const verified = verifiedLanguagePages({ pages, site, primaryLanguage: language })
  const counting = countingLanguagePages({ pages, choices, site, primaryLanguage: language })
  const waiting = languagePageCandidates({ embedMetadata, site, primaryLanguage: language }).filter(
    (key) => !pages?.[key]?.verifiedAt,
  )
  if (verified.size === 0 && waiting.length === 0) return null

  const name = (code: string) => (isValidLocale(code) ? getLocaleLabel(code) : code)
  const address = (key: string) => {
    const parts = splitMountKey(key)
    return parts ? `${parts.domain}${normalizeMountPath(parts.mount)}` : key
  }
  // A key is the URL the widget reported, so only its scheme needs checking before it is an href.
  const link = (key: string) =>
    /^https?:\/\//.test(key) ? (
      <a href={key} rel="noreferrer" target="_blank">
        {address(key)}
      </a>
    ) : (
      address(key)
    )

  return (
    <section className={styles.section}>
      <h3 className={styles.heading}>Pages in other languages</h3>
      <p className={styles.intro}>
        Your main page is in {name(localeForLanguage(language))}. Search engines send people who
        speak another language to your page in it, and to We Meditate’s map where you have none.
      </p>
      <ul className={styles.actions}>
        {[...verified].map(([locale, list]) => {
          const current = counting.get(locale)
          return (
            <li key={locale}>
              <strong>{name(locale)}</strong>
              {list.length === 1 ? (
                <>: {link(list[0].key)}</>
              ) : (
                <>
                  {current ? <>: {link(current.key)}</> : null}
                  <SelectInput
                    label={`Page that counts for ${name(locale)}`}
                    name={`languagePages.${locale}`}
                    onChange={(option) => {
                      const mount = (option as { value?: string } | null)?.value
                      if (mount) onPick(locale, mount)
                    }}
                    options={list.map((page) => ({ label: address(page.key), value: page.mount }))}
                    path={`languagePages.${locale}`}
                    value={current?.mount}
                  />
                </>
              )}
            </li>
          )
        })}
        {waiting.map((key) => {
          const reported = embedMetadata?.[key]?.locale
          return (
            <li key={key}>
              {link(key)}: Map reported{reported ? ` in ${name(reported)}` : ''} on this page. We
              will confirm overnight before publishing to search engines (Google, etc.).
            </li>
          )
        })}
      </ul>
    </section>
  )
}
