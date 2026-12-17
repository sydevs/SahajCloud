'use client'

import { Button, ChevronIcon } from '@payloadcms/ui'
import { type CSSProperties, type ReactNode, useMemo, useState } from 'react'

import { StackedTable } from '@/components/admin/helpers/stackedTable'
import { treeOrder, type TreePlacement, type TreeRow } from '@/lib/utilities/treeOrder'

import styles from './TreeTable.module.css'

/** Past this many rows the tree starts collapsed to its top level. */
const OPEN_UP_TO = 50

type TitledRow = TreeRow & { title: string }

/**
 * Payload's `Table`, drawn as a collapsible tree: each parent is followed by
 * its children, indented in the first column. It takes every row at once, so it
 * has no paging or column sorting.
 */
export function TreeTable<Row extends TitledRow>({
  actions,
  columns,
  rows,
}: {
  /** Drawn above the table, opposite "Expand all". */
  actions?: ReactNode
  /** The first column is the one indented. */
  columns: { accessor: string; cell: (row: Row) => ReactNode; heading: ReactNode }[]
  rows: Row[]
}) {
  const placed = useMemo(() => treeOrder(rows), [rows])
  const parentIds = useMemo(
    () => placed.filter(({ hasChildren }) => hasChildren).map(({ index }) => rows[index].id),
    [placed, rows],
  )
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(
    () => new Set(rows.length > OPEN_UP_TO ? parentIds : []),
  )

  const toggle = (id: number) =>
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
        columns={columns.map(({ accessor, cell, heading }, position) => ({
          accessor,
          heading,
          cells: visible.map((placement) => {
            const content = cell(rows[placement.index])
            return position === 0 ? indented(placement, content) : content
          }),
        }))}
        rows={visible.map(({ index }) => rows[index])}
        verticalAlign="middle"
      />
    </>
  )
}
