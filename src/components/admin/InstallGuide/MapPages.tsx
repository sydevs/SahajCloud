'use client'

import type { MapPageRow, PageOption } from './mapPageRows'

import { Button, ExternalLinkIcon } from '@payloadcms/ui'
import React from 'react'

import { StackedTable } from '@/components/admin/helpers/stackedTable'

import styles from './InstallGuide.module.css'
import { pageStatus } from './mapPageRows'

const TONE = {
  pass: styles.statusDone,
  warning: styles.statusWarning,
  fail: styles.statusFailed,
  quiet: styles.statusTodo,
} as const

/**
 * The body of step 4's "Your map pages" card: one row per language, its pages as a radio group,
 * and the status of the one selected (`mapPageRows.ts` derives all three).
 */
export function MapPages(props: {
  rows: MapPageRow[]
  onPick: (locale: string, mount: string) => void
  onPickDefault: (mount: string) => void
  /** Drop a page the check can no longer find; resolves once the row is re-read. */
  onRemove: (option: PageOption) => Promise<void>
}): React.ReactElement {
  const { rows, onPick, onPickDefault, onRemove } = props
  const [removing, setRemoving] = React.useState<string | null>(null)
  return (
    <>
      <p className={styles.intro}>
        Add the atlas to any page on your website. Once we’ve detected it, it will appear below. If
        you have multiple pages for a single language, you can select which is the official page
        below. This feature is used to improve your Google search ranking.
      </p>
      <div className={`${styles.appearanceTable} ${styles.mapPagesTable}`}>
        <StackedTable
          appearance="condensed"
          columns={[
            {
              accessor: 'language',
              cells: rows.map((row) => (
                <span key={row.locale}>
                  <span className={styles.milestoneLabel}>{row.name}</span>
                  {row.isDefault ? (
                    <span className={styles.milestoneNote}>Your site’s default language</span>
                  ) : null}
                </span>
              )),
              heading: 'Language',
            },
            {
              accessor: 'page',
              cells: rows.map((row) => (
                <span className={styles.pageOptions} key={row.locale} role="radiogroup">
                  {row.options.map((option) => {
                    const id = `map-page-${row.locale}-${option.key}`
                    const checked = option.key === row.selected.key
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
                            name={`map-page-${row.locale}`}
                            onChange={() =>
                              row.isDefault
                                ? onPickDefault(option.mount)
                                : onPick(row.locale, option.mount)
                            }
                            type="radio"
                          />
                          <label className="radio-input__styled-radio" htmlFor={id} />
                        </span>
                        <span>
                          <label htmlFor={id}>{option.address}</label>
                          {/* A key is the URL the widget reported, so only its scheme needs checking. */}
                          {/^https?:\/\//.test(option.key) ? (
                            <a
                              aria-label={`Open ${option.address} in a new tab`}
                              className={styles.openPage}
                              href={option.key}
                              rel="noreferrer"
                              target="_blank"
                            >
                              <ExternalLinkIcon />
                            </a>
                          ) : null}
                          {option.removable ? (
                            <span className={styles.removePage}>
                              <Button
                                aria-label={`Remove ${option.address}`}
                                buttonStyle="secondary"
                                disabled={removing !== null}
                                margin={false}
                                onClick={() => {
                                  setRemoving(option.key)
                                  void onRemove(option).finally(() => setRemoving(null))
                                }}
                                size="xsmall"
                              >
                                {removing === option.key ? 'Removing…' : 'Remove'}
                              </Button>
                            </span>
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
              cells: rows.map((row) => {
                const status = pageStatus(row)
                return (
                  <span key={row.locale}>
                    <span className={TONE[status.tone]}>{status.word}</span>
                    <span className={styles.milestoneNote}>{status.note}</span>
                  </span>
                )
              }),
              heading: 'Status',
            },
          ]}
          rows={rows.map((row) => ({ id: row.locale }))}
        />
      </div>
    </>
  )
}
