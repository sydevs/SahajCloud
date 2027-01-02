'use client'

import type { ComponentProps, ReactNode } from 'react'

import { Table } from '@payloadcms/ui'
import { Fragment } from 'react'

import styles from './stackedTable.module.css'

/** The exact element type Payload's `Table` expects in `columns`. */
type PayloadColumn = NonNullable<ComponentProps<typeof Table>['columns']>[number]

/**
 * Build a column for Payload's `Table`.
 *
 * `field` is required by the `Column` type but never read at runtime, so a stub
 * satisfies it — which is why this is a helper rather than an object literal at
 * each call site.
 */
function tableColumn(accessor: string, heading: ReactNode, cells: ReactNode[]): PayloadColumn {
  return { accessor, active: true, Heading: heading, renderedCells: cells, field: {} as never }
}

export type StackedColumn = {
  accessor: string
  /** One node per row, in the order `rows` gives them. */
  cells: ReactNode[]
  heading: ReactNode
  /**
   * What these cells are called once stacked, where `heading` is a control
   * rather than the plain name.
   */
  label?: ReactNode
}

/**
 * Payload's `Table`, plus a phone layout: under 700px each row becomes one
 * block of named lines.
 *
 * `Table` only scrolls sideways, so a column past the edge is a column nobody
 * finds — and stacking the rows alone leaves every value unnamed, because the
 * header row then sits above the first row only. So each cell carries its own
 * label, which the stylesheet hides while the table is a table.
 *
 * ⚠ **The title column takes no label.** It names the row, and "Region: Pune"
 * above the rest reads as one field among them.
 */
export function StackedTable({
  appearance,
  columns,
  rows,
  titleColumn = columns[0]?.accessor,
  verticalAlign = 'top',
}: {
  appearance?: 'condensed' | 'default'
  columns: StackedColumn[]
  /** The accessor of the column naming each row. The first, unless said otherwise. */
  titleColumn?: string
  /** Payload's `Table` tops every cell; a row of one-line values reads better centred. */
  verticalAlign?: 'middle' | 'top'
  /** `Table` reads nothing off a row but `id`. */
  rows: { id: number | string }[]
}) {
  return (
    <div className={`${styles.stacked} ${verticalAlign === 'middle' ? styles.middle : ''}`}>
      <Table
        appearance={appearance}
        columns={columns.map(({ accessor, cells, heading, label }) => {
          const name =
            accessor === titleColumn
              ? undefined
              : (label ?? (typeof heading === 'string' ? heading : undefined))
          if (name === undefined) return tableColumn(accessor, heading, cells)
          return tableColumn(
            accessor,
            heading,
            // A cell with nothing in it keeps its empty cell, which the stacked
            // layout leaves out rather than naming a blank line.
            cells.map((cell, row) =>
              cell == null ? (
                cell
              ) : (
                <Fragment key={rows[row].id}>
                  <span className={styles.label}>{name}</span>
                  {cell}
                </Fragment>
              ),
            ),
          )
        })}
        data={rows.map(({ id }) => ({ id }))}
      />
    </div>
  )
}
