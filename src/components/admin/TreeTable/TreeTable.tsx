'use client'

import { Button, ChevronIcon } from '@payloadcms/ui'
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react'

import { CountBadge } from '@/components/admin/helpers/CountBadge'
import { type StackedColumn, StackedTable } from '@/components/admin/helpers/stackedTable'
import { treeOrder, type TreePlacement, type TreeRow } from '@/lib/utilities/treeOrder'

import styles from './TreeTable.module.css'

/** A row of the tree, with the name its expand button is labelled by. */
export type TreeTableRow = TreeRow & { title: string }

/**
 * Payload's `Table` as a collapsible tree: each parent is followed by its
 * children, indented in one column. It takes rendered cells, so a row need not
 * be a document.
 */
export function TreeTable({
  actions,
  columns,
  rows,
  startCollapsed = false,
  treeColumn,
}: {
  /** Drawn above the table, opposite "Expand all". */
  actions?: ReactNode
  /** One cell per row, in `rows` order. */
  columns: StackedColumn[]
  rows: TreeTableRow[]
  /** Open on the top level alone, until the reader expands or collapses something. */
  startCollapsed?: boolean
  /** The accessor of the column that is indented and holds the expand buttons. */
  treeColumn: string | undefined
}) {
  const placed = useMemo(() => treeOrder(rows), [rows])
  const parentIds = useMemo(
    () =>
      placed
        .filter(({ descendantCount }) => descendantCount > 0)
        .map(({ index }) => rows[index].id),
    [placed, rows],
  )
  const [chosen, setCollapsed] = useState<ReadonlySet<number | string>>()
  const collapsed = chosen ?? new Set(startCollapsed ? parentIds : [])

  const toggle = (id: number | string) => {
    const next = new Set(collapsed)
    if (!next.delete(id)) next.add(id)
    setCollapsed(next)
  }

  const visible = placed.filter(({ ancestorIds }) => !ancestorIds.some((id) => collapsed.has(id)))
  const anyCollapsed = parentIds.some((id) => collapsed.has(id))

  const indented = ({ ancestorIds, descendantCount, index }: TreePlacement, cell: ReactNode) => {
    const { id, title } = rows[index]
    const open = !collapsed.has(id)
    return (
      <div
        className={styles.title}
        key={id}
        style={{ '--tree-depth': ancestorIds.length } as CSSProperties}
      >
        {descendantCount > 0 ? (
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
        {!open && (
          <span className={styles.count}>
            <CountBadge value={descendantCount} />
          </span>
        )}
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
            column.accessor === treeColumn
              ? indented(placement, column.cells[placement.index])
              : column.cells[placement.index],
          ),
        }))}
        rows={visible.map(({ index }) => ({ id: rows[index].id }))}
        titleColumn={treeColumn}
        verticalAlign="middle"
      />
    </>
  )
}
