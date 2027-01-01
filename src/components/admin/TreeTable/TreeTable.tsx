'use client'

import { Button, ChevronIcon } from '@payloadcms/ui'
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react'

import { type StackedColumn, StackedTable } from '@/components/admin/helpers/stackedTable'
import { treeOrder, type TreePlacement, type TreeRow } from '@/lib/utilities/treeOrder'

import styles from './TreeTable.module.css'

/** Past this many rows the tree starts collapsed to its top level. */
const OPEN_UP_TO = 50

/** A row of the tree: its place in it, and the name its chevron is labelled by. */
export type TreeTableRow = TreeRow & { title: string }

/**
 * Payload's `Table`, drawn as a collapsible tree: each parent is followed by
 * its children, indented in one column.
 *
 * Cells arrive already rendered, one per row — the shape Payload's own
 * `columnState` carries — so the tree knows no collection and reorders
 * whatever it is handed. It draws every row it is given, and pages none.
 */
export function TreeTable({
  actions,
  columns,
  rows,
  treeColumn,
}: {
  /** Drawn above the table, opposite "Expand all". */
  actions?: ReactNode
  /** One cell per row, in `rows` order. */
  columns: StackedColumn[]
  rows: TreeTableRow[]
  /** The accessor of the column carrying the indent and the chevron. */
  treeColumn?: string
}) {
  const indentIn = treeColumn ?? columns[0]?.accessor
  const placed = useMemo(() => treeOrder(rows), [rows])
  const parentIds = useMemo(
    () => placed.filter(({ hasChildren }) => hasChildren).map(({ index }) => rows[index].id),
    [placed, rows],
  )
  const [collapsed, setCollapsed] = useState<ReadonlySet<number | string>>(
    () => new Set(rows.length > OPEN_UP_TO ? parentIds : []),
  )

  const toggle = (id: number | string) =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  const visible = placed.filter(({ ancestorIds }) => !ancestorIds.some((id) => collapsed.has(id)))
  const anyCollapsed = parentIds.some((id) => collapsed.has(id))

  const indented = ({ ancestorIds, hasChildren, index }: TreePlacement, cell: ReactNode) => {
    const { id, title } = rows[index]
    const open = !collapsed.has(id)
    return (
      <div
        className={styles.title}
        key={id}
        style={{ '--tree-depth': ancestorIds.length } as CSSProperties}
      >
        {hasChildren ? (
          <button
            aria-expanded={open}
            aria-label={`Show what is under ${title}`}
            className={styles.toggle}
            onClick={() => toggle(id)}
            type="button"
          >
            <ChevronIcon direction={open ? 'down' : 'right'} size="small" />
          </button>
        ) : (
          parentIds.length > 0 && <span className={styles.spacer} />
        )}
        {cell}
      </div>
    )
  }

  return (
    <>
      <div className={styles.toolbar}>
        {actions}
        {parentIds.length > 0 && (
          <Button
            buttonStyle="secondary"
            className={styles.toggleAll}
            margin={false}
            onClick={() => setCollapsed(new Set(anyCollapsed ? [] : parentIds))}
            size="small"
          >
            {anyCollapsed ? 'Expand all' : 'Collapse all'}
          </Button>
        )}
      </div>
      <StackedTable
        appearance="condensed"
        columns={columns.map((column) => ({
          ...column,
          cells: visible.map((placement) =>
            column.accessor === indentIn
              ? indented(placement, column.cells[placement.index])
              : column.cells[placement.index],
          ),
        }))}
        rows={visible.map(({ index }) => ({ id: rows[index].id }))}
        verticalAlign="middle"
      />
    </>
  )
}
