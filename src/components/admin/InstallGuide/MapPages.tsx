'use client'

import { ExternalLinkIcon } from '@payloadcms/ui'
import React from 'react'

import { StackedTable } from '@/components/admin/helpers/stackedTable'
import type { EmbedMetadata } from '@/lib/clients/embedMetadata'
import { countingLanguagePages, languagePageCandidates } from '@/lib/clients/languagePages'
import { normalizeMountPath, siteHosts } from '@/lib/clients/site'
import type { CanonicalVerification } from '@/lib/clients/verification'
import { CANONICAL_FAILURE_LIMIT, splitMountKey } from '@/lib/clients/verification'
import { getLocaleLabel, isValidLocale, localeForLanguage } from '@/lib/locales'
import type { Client, ClientLanguagePageChoices, ClientLanguagePages } from '@/payload-types'
import { normalizeHost } from '@/plugins/usage/originEnforcement'

import styles from './InstallGuide.module.css'

/**
 * What the checks know about one page.
 *
 * - `live` — the last check found the map, and the page is used.
 * - `failing` — verified once, but the map was missing at the last check; it is still used until
 *   {@link CANONICAL_FAILURE_LIMIT} checks in a row fail.
 * - `stopped` — that many failed, so it is no longer used.
 * - `unchecked` — reported by the widget, never loaded by a check.
 */
type PageHealth = 'live' | 'failing' | 'stopped' | 'unchecked'

interface PageOption {
  key: string
  mount: string
  health: PageHealth
  failureCount: number
  /** Its own path router's `base` is set, but the host does not serve the paths below it. */
  queryOnly: boolean
}

/**
 * "Your map pages" (sydevs/SahajAtlasWeb#667): every page the map runs on, one row per language,
 * the page search engines get for it, and what the checks found there.
 *
 * Nothing here is typed in: a page is listed once the widget on it reports its language, and is
 * used once the overnight check has loaded it. Every language lists its pages alike. In the site's
 * default language the choice is the setup page itself, so picking another rewrites the Atlas
 * address (`onPickDefault`); in any other it is stored per language, may name an unchecked page,
 * and counts once that page is verified (`countingLanguagePages`). Renders nothing while the setup
 * page is the only page.
 */
export function MapPages(props: {
  pages: ClientLanguagePages | null | undefined
  choices: ClientLanguagePageChoices | null | undefined
  site: Client['site'] | null
  language: string | null
  embedMetadata: EmbedMetadata | null
  verification: CanonicalVerification | null
  onPick: (locale: string, mount: string) => void
  onPickDefault: (mount: string) => void
}): React.ReactElement | null {
  const { pages, choices, site, language, embedMetadata, verification, onPick, onPickDefault } =
    props
  const hosts = siteHosts(site?.domain)
  const main = localeForLanguage(language)
  const counting = countingLanguagePages({ pages, choices, site, primaryLanguage: language })

  const options = new Map<string, PageOption[]>()
  const offer = (locale: string, option: PageOption) =>
    options.set(locale, [...(options.get(locale) ?? []), option])
  if (site?.domain && site.page) {
    offer(main, setupOption(site.domain, site.page, verification))
  }
  for (const [key, page] of Object.entries(pages ?? {})) {
    const parts = splitMountKey(key)
    if (!parts || !page.locale || !hosts.includes(normalizeHost(parts.domain) ?? '')) continue
    if (site?.page && normalizeMountPath(parts.mount) === normalizeMountPath(site.page)) continue
    const failureCount = page.failureCount ?? 0
    offer(page.locale, {
      key,
      mount: parts.mount,
      health: page.verifiedAt ? (failureCount > 0 ? 'failing' : 'live') : 'stopped',
      failureCount,
      queryOnly: typeof page.base === 'string' && page.routing === 'query',
    })
  }
  for (const key of languagePageCandidates({ embedMetadata, site })) {
    const locale = embedMetadata?.[key]?.locale
    const parts = splitMountKey(key)
    if (!locale || !parts || pages?.[key]) continue
    offer(locale, {
      key,
      mount: parts.mount,
      health: 'unchecked',
      failureCount: 0,
      queryOnly: false,
    })
  }
  if ([...options.values()].flat().length < 2) return null

  const name = (code: string) => (isValidLocale(code) ? getLocaleLabel(code) : code)
  const address = (key: string) => {
    const parts = splitMountKey(key)
    return parts ? `${parts.domain}${normalizeMountPath(parts.mount)}` : key
  }
  const locales = [...options.keys()].sort(
    (a, b) => Number(b === main) - Number(a === main) || name(a).localeCompare(name(b)),
  )
  const same = (a: string | null | undefined, b: string) =>
    a != null && normalizeMountPath(a) === normalizeMountPath(b)

  const rows = locales.map((locale) => {
    const list = options.get(locale)!
    const mount =
      locale === main
        ? site?.page
        : (choices?.[locale] ?? counting.get(locale)?.mount ?? list[0].mount)
    const selected = list.find((option) => same(mount, option.mount)) ?? list[0]
    // What search engines get while the selected page is not in use.
    const fallback =
      locale === main
        ? 'We Meditate’s map'
        : (() => {
            const used = counting.get(locale)
            return used && !same(used.mount, selected.mount)
              ? address(used.key)
              : 'We Meditate’s map'
          })()
    return { locale, list, selected, fallback }
  })

  return (
    <section className={styles.section}>
      <h3 className={styles.heading}>Your map pages</h3>
      <p className={styles.intro}>
        Pages on your site that show the map, by language. Pick the page search engines use for each
        language; languages with none use We Meditate’s map. A page appears here once the map loads
        on it.
      </p>
      <div className={styles.appearanceTable}>
        <StackedTable
          appearance="condensed"
          columns={[
            {
              accessor: 'language',
              cells: rows.map(({ locale }) => (
                <span key={locale}>
                  <span className={styles.milestoneLabel}>{name(locale)}</span>
                  {locale === main ? (
                    <span className={styles.milestoneNote}>Your site’s default language</span>
                  ) : null}
                </span>
              )),
              heading: 'Language',
            },
            {
              accessor: 'page',
              cells: rows.map(({ locale, list, selected }) => (
                <span className={styles.pageOptions} key={locale} role="radiogroup">
                  {list.map((option) => {
                    const id = `map-page-${locale}-${option.key}`
                    const checked = option.key === selected.key
                    return (
                      <span className={styles.pageOption} key={option.key}>
                        <span
                          className={['radio-input', checked && 'radio-input--is-selected']
                            .filter(Boolean)
                            .join(' ')}
                        >
                          <input
                            checked={checked}
                            id={id}
                            name={`map-page-${locale}`}
                            onChange={() =>
                              locale === main
                                ? onPickDefault(option.mount)
                                : onPick(locale, option.mount)
                            }
                            type="radio"
                          />
                          <label className="radio-input__styled-radio" htmlFor={id} />
                        </span>
                        <span>
                          <label htmlFor={id}>{address(option.key)}</label>
                          {/* A key is the URL the widget reported, so only its scheme needs checking. */}
                          {/^https?:\/\//.test(option.key) ? (
                            <a
                              aria-label={`Open ${address(option.key)} in a new tab`}
                              className={styles.openPage}
                              href={option.key}
                              rel="noreferrer"
                              target="_blank"
                            >
                              <ExternalLinkIcon />
                            </a>
                          ) : null}
                        </span>
                      </span>
                    )
                  })}
                </span>
              )),
              heading: 'Page',
            },
            {
              accessor: 'status',
              cells: rows.map(({ locale, selected, fallback }) => (
                <PageStatus
                  fallback={fallback}
                  isDefault={locale === main}
                  key={locale}
                  option={selected}
                />
              )),
              heading: 'Status',
            },
          ]}
          rows={rows.map(({ locale }) => ({ id: locale }))}
        />
      </div>
    </section>
  )
}

/** The setup page as an option: its health is the install check's. */
function setupOption(
  domain: string,
  page: string,
  verification: CanonicalVerification | null,
): PageOption {
  const verified = verification?.verified
  const current =
    !!verified &&
    normalizeHost(verified.domain) === normalizeHost(domain) &&
    normalizeMountPath(verified.mount) === normalizeMountPath(page)
  const failureCount = current ? (verification?.failureCount ?? 0) : 0
  return {
    key: `https://${domain}${page}`,
    mount: page,
    health: !current
      ? 'unchecked'
      : failureCount >= CANONICAL_FAILURE_LIMIT
        ? 'stopped'
        : failureCount > 0
          ? 'failing'
          : 'live',
    failureCount,
    queryOnly: current && !!verified?.base && verification?.routingProbe?.verdict === 'query',
  }
}

/** The selected page's status, and what search engines get meanwhile where that is not it. */
function PageStatus(props: {
  option: PageOption
  fallback: string
  isDefault: boolean
}): React.ReactElement {
  const { option, fallback, isDefault } = props
  const [word, tone, note] = ((): [string, string | undefined, string] => {
    switch (option.health) {
      case 'live':
        return [
          'Live',
          styles.statusDone,
          option.queryOnly
            ? 'Class links here end in ?atlas=…, because your site doesn’t serve the pages below this one.'
            : 'Search engines get this page.',
        ]
      case 'failing':
        return [
          `Check failed (${option.failureCount} of ${CANONICAL_FAILURE_LIMIT})`,
          styles.statusWarning,
          `The map wasn’t found here at the last check. After ${CANONICAL_FAILURE_LIMIT} failed checks in a row, search engines get ${fallback} instead.`,
        ]
      case 'stopped':
        return [
          'Not in use',
          styles.statusFailed,
          `The map wasn’t found here ${CANONICAL_FAILURE_LIMIT} times in a row, so search engines get ${fallback}.`,
        ]
      case 'unchecked':
        return [
          'Not checked yet',
          styles.statusTodo,
          isDefault
            ? `Press Check my site, or we’ll check it tonight. Until then search engines get ${fallback}.`
            : `We’ll check it tonight. Until then search engines get ${fallback}.`,
        ]
    }
  })()
  return (
    <span>
      <span className={tone}>{word}</span>
      <span className={styles.milestoneNote}>{note}</span>
    </span>
  )
}
