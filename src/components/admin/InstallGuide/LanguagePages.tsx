'use client'

import { Button } from '@payloadcms/ui'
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

  const byName = (a: string, b: string) => name(a).localeCompare(name(b))
  const rows: Row[] = [
    ...[...verified.keys()].sort(byName).flatMap((locale) => {
      const inUse = counting.get(locale)
      return [...verified.get(locale)!]
        .sort((a, b) => Number(b.key === inUse?.key) - Number(a.key === inUse?.key))
        .map((page): Row =>
          page.key === inUse?.key
            ? { key: page.key, locale, state: 'inUse' }
            : { key: page.key, locale, state: 'spare', mount: page.mount },
        )
    }),
    ...waiting.map((key): Row => ({
      key,
      locale: embedMetadata?.[key]?.locale ?? null,
      state: 'waiting',
    })),
  ]

  return (
    <section className={styles.section}>
      <h3 className={styles.heading}>Pages in other languages</h3>
      <p className={styles.intro}>
        Your main page is in {name(localeForLanguage(language))}. Search engines send people who
        speak another language to your page in it, and to We Meditate’s map where you have none. A
        page appears here once the map on it reports its language.
      </p>
      <div className={styles.appearanceTable}>
        <StackedTable
          appearance="condensed"
          columns={[
            {
              accessor: 'language',
              cells: rows.map((row) => (row.locale ? name(row.locale) : 'Unknown')),
              heading: 'Language',
            },
            {
              accessor: 'page',
              cells: rows.map((row) => link(row.key)),
              heading: 'Page',
            },
            {
              accessor: 'status',
              cells: rows.map((row) => (
                <Status key={row.key} name={name} onPick={onPick} row={row} />
              )),
              heading: 'Status',
            },
          ]}
          rows={rows.map((row) => ({ id: row.key }))}
        />
      </div>
    </section>
  )
}

type Row =
  | { key: string; locale: string; state: 'inUse' }
  | { key: string; locale: string; state: 'spare'; mount: string }
  | { key: string; locale: string | null; state: 'waiting' }

function Status(props: {
  row: Row
  name: (code: string) => string
  onPick: (locale: string, mount: string) => void
}): React.ReactElement {
  const { row, name, onPick } = props
  if (row.state === 'inUse') {
    return (
      <span>
        <span className={styles.statusDone}>In use</span>
        <span className={styles.milestoneNote}>
          Search engines send {name(row.locale)} speakers here
        </span>
      </span>
    )
  }
  if (row.state === 'spare') {
    return (
      <span className={styles.languageStatus}>
        <span className={styles.statusTodo}>Not in use</span>
        <Button
          buttonStyle="secondary"
          margin={false}
          onClick={() => onPick(row.locale, row.mount)}
          size="small"
        >
          Use this page instead
        </Button>
      </span>
    )
  }
  return (
    <span>
      <span className={styles.statusTodo}>Waiting for confirmation</span>
      <span className={styles.milestoneNote}>
        Map reported{row.locale ? ` in ${name(row.locale)}` : ''} on this page. We will confirm
        overnight before publishing to search engines (Google, etc.).
      </span>
    </span>
  )
}
