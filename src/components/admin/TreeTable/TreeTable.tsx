'use client'

import { Button, ChevronIcon } from '@payloadcms/ui'
import { type CSSProperties, type MouseEvent, type ReactNode, useMemo, useState } from 'react'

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
  /** Open on the top level alone. Read once, when the tree mounts. */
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
  const [collapsed, setCollapsed] = useState<ReadonlySet<number | string>>(
    () => new Set(startCollapsed ? parentIds : []),
  )

  const toggle = (id: number | string) =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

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

  // The whole cell expands, and not only the button in it. Payload's `Table`
  // draws the cell, so the click is caught here.
  const expandFromCell = ({ target }: MouseEvent<HTMLDivElement>) => {
    if (!(target instanceof Element) || target.closest('a, button')) return
    target.closest('td')?.querySelector<HTMLButtonElement>(`.${styles.toggle}`)?.click()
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
      {/* A wider target for the button in the cell, which the keyboard reaches. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div className={styles.tree} onClick={expandFromCell}>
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
          verticalAlign="middle"
        />
      </div>
    </>
  )
}
