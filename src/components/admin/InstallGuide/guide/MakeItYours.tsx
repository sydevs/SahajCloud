'use client'

import { Button } from '@payloadcms/ui'
import React from 'react'

import { StackedTable } from '@/components/admin/helpers/stackedTable'
import {
  type Appearance,
  BRAND_COLOR_LABELS,
  type BrandColorColumn,
  DEFAULT_SERVICE_LOGO,
  effectiveColor,
  isBrandColor,
} from '@/lib/clients/appearance'

import styles from '../InstallGuide.module.css'
import { Section } from './parts'

/**
 * The last numbered section: four small tiles — the logo and the three brand colours, each
 * showing the default when there is none of its own — then a table of where replies and
 * subscribers go, and the way to the fields that set all of it.
 */
export function MakeItYours({
  appearance,
  editUrl,
  number,
}: {
  appearance: Appearance
  editUrl: string
  number: number
}): React.ReactElement {
  const settings = [
    {
      id: 'replies',
      label: 'Replies go to',
      value: appearance.replyTo,
    },
    ...(appearance.mailingList === undefined
      ? []
      : [
          {
            id: 'list',
            label: 'Mailing List',
            value: appearance.mailingList ?? 'None yet',
          },
        ]),
  ]
  return (
    <Section
      heading="Make it yours"
      intro="How your map and registration emails look now."
      number={number}
    >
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
        {(Object.keys(BRAND_COLOR_LABELS) as BrandColorColumn[]).map((column) => {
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
        })}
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
      <div>
        <Button buttonStyle="secondary" el="link" margin={false} url={editUrl}>
          Change these settings
        </Button>
      </div>
    </Section>
  )
}
