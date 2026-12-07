'use client'

import type { AvailabilityRow } from './availability'
import type { StaticDescription, StaticLabel } from 'payload'
import type { CSSProperties } from 'react'

import { FieldDescription, FieldLabel, Pill } from '@payloadcms/ui'
import React from 'react'

import { StackedTable } from '@/components/admin/helpers/stackedTable'

import styles from './PageAvailability.module.css'

/**
 * Where the page stands in each service, as one condensed table of service and
 * status — a status `Pill` as the event Registrations table draws one.
 *
 * The field's whole client half: nothing here reads form state, so the server
 * component beside it hands over finished rows. ⚠ **`FieldLabel` is passed no
 * `path`**, so it renders a `<span>` rather than a label resolving to a control
 * this read-only panel does not have (`docs/rules/admin-ui.md`).
 */
export function AvailabilityField({
  description,
  label,
  path,
  rows,
  style,
}: {
  description?: StaticDescription
  label?: StaticLabel
  path: string
  rows: AvailabilityRow[]
  style?: CSSProperties
}): React.ReactElement {
  return (
    <div className="field-type" style={style}>
      <FieldLabel label={label} />
      <div className={`field-type__wrap ${styles.availability}`}>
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
              heading: null,
            },
            {
              accessor: 'status',
              cells: rows.map((row) => (
                <Pill key={row.service} pillStyle={row.pillStyle} size="small">
                  {row.status}
                </Pill>
              )),
              heading: null,
            },
          ]}
          rows={rows.map((row) => ({ id: row.service }))}
        />
        <FieldDescription description={description} path={path} />
      </div>
    </div>
  )
}
