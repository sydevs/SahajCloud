'use client'

import React from 'react'

import { StackedTable } from '@/components/admin/helpers/stackedTable'
import {
  ATLAS_DEFAULT_COLORS,
  BRAND_COLOR_LABELS,
  DEFAULT_SERVICE_LOGO,
  effectiveColor,
  isBrandColor,
} from '@/lib/clients/appearance'

import styles from './InstallGuide.module.css'

/** A website's or app's look, as the Atlas tab holds it. */
export interface Appearance {
  logoUrl: string | null
  colors: Record<keyof typeof ATLAS_DEFAULT_COLORS, string | null>
  /**
   * Where a seeker's reply lands: the support email, else the sender address
   * (`USER_EMAIL_FROM`, server-only), since a registration email without one
   * carries no Reply-To.
   */
  replyTo: string
  /** The mailing-list provider's name while the list is on, else `null`. Absent for an app. */
  mailingList?: string | null
}

/**
 * Four small tiles — the logo and the three brand colours — each showing the
 * default when there is none of its own, and a two-row table of where
 * replies and subscribers go, the other two things the Atlas tab sets.
 */
export function AppearancePreview({ appearance }: { appearance: Appearance }) {
  const settings = [
    {
      id: 'replies',
      label: 'Contact Email',
      value: `${appearance.replyTo} — Seekers’ replies to emails are sent here`,
    },
    ...(appearance.mailingList === undefined
      ? []
      : [
          {
            id: 'list',
            label: 'Mailing List',
            value:
              appearance.mailingList ??
              'None configured — configure it to automatically subscribe new seekers to your mailing list',
          },
        ]),
  ]
  return (
    <>
      <div className={styles.appearance}>
        <figure className={styles.tile}>
          <img
            alt=""
            className={styles.tileLogo}
            src={appearance.logoUrl ?? DEFAULT_SERVICE_LOGO}
          />
          <figcaption>
            Logo
            <span className={styles.tileNote}>{appearance.logoUrl ? 'Yours' : 'Default'}</span>
          </figcaption>
        </figure>
        {(Object.keys(BRAND_COLOR_LABELS) as Array<keyof typeof ATLAS_DEFAULT_COLORS>).map(
          (column) => {
            const value = appearance.colors[column]
            const color = effectiveColor(column, value)
            return (
              <figure className={styles.tile} key={column}>
                <span className={styles.tileColor} style={{ background: color }} />
                <figcaption>
                  {BRAND_COLOR_LABELS[column]}
                  <span className={styles.tileNote}>
                    {color.toUpperCase()} {isBrandColor(value) ? '' : '· Default'}
                  </span>
                </figcaption>
              </figure>
            )
          },
        )}
      </div>
      <div className={styles.appearanceTable}>
        <StackedTable
          appearance="condensed"
          columns={[
            {
              accessor: 'setting',
              cells: settings.map(({ label }) => label),
              heading: 'Setting',
            },
            {
              accessor: 'value',
              cells: settings.map(({ value }) => value),
              heading: 'Current',
            },
          ]}
          rows={settings}
        />
      </div>
    </>
  )
}
