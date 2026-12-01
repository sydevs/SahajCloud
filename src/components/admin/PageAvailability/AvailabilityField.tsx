'use client'

import type { PageAvailabilityReport } from './availability'
import type { StaticLabel } from 'payload'
import type { CSSProperties } from 'react'

import { FieldLabel } from '@payloadcms/ui'
import React from 'react'

import { StackedTable } from '@/components/admin/helpers/stackedTable'

import styles from './PageAvailability.module.css'

/**
 * Where the page stands in each service, as one condensed table — the shape the
 * Install tab's progress uses, since both answer "which of these is done" at a
 * glance.
 *
 * The field's whole client half: `StackedTable` and `FieldLabel` are client
 * components, and nothing here reads form state, so the server component beside
 * it hands over a finished report. ⚠ **`FieldLabel` is passed no `path`**, so it
 * renders a `<span>` rather than a label resolving to a control this read-only
 * panel does not have (`docs/rules/admin-ui.md`).
 */
export function AvailabilityField({
  label,
  report: { hint, rows },
  style,
}: {
  label?: StaticLabel
  report: PageAvailabilityReport
  style?: CSSProperties
}): React.ReactElement {
  return (
    <div className="field-type" style={style}>
      <FieldLabel label={label} />
      <div className="field-type__wrap">
        <StackedTable
          appearance="condensed"
          columns={[
            {
              accessor: 'service',
              cells: rows.map((row) => (
                <span className={styles.service} key={row.service}>
                  <span>{row.label}</span>
                  {row.note ? <span className={styles.note}>{row.note}</span> : null}
                </span>
              )),
              heading: 'Service',
            },
            {
              accessor: 'status',
              cells: rows.map((row) => (
                <span className={`${styles.status} ${styles[row.tone]}`} key={row.service}>
                  {row.status}
                </span>
              )),
              heading: 'Status',
            },
          ]}
          rows={rows.map((row) => ({ id: row.service }))}
        />
        {hint ? <p className={styles.hint}>{hint}</p> : null}
      </div>
    </div>
  )
}
