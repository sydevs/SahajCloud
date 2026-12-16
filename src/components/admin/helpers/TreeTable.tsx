'use client'

import { Button } from '@payloadcms/ui'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { type CSSProperties, useMemo, useState } from 'react'

import { type StackedColumn, StackedTable } from './stackedTable'
import { treeOrder, type TreeRow } from './treeOrder'
import styles from './TreeTable.module.css'

/** Past this many rows the tree starts collapsed to its top level. */
const OPEN_UP_TO = 50

/**
 * Payload's `Table`, drawn as a collapsible tree: each parent is followed by
 * its children, indented in the first column.
 *
 * Payload's own tables order rows by a query's sort alone, which no column of a
 * self-referential collection answers with a tree. So this takes every row at
 * once, with no paging or column sorting.
 */
export function TreeTable({
  columns,
  rows,
}: {
  /** Cells in the order of `rows`. The first column is the one indented. */
  columns: StackedColumn[]
  rows: (TreeRow & { title: string })[]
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

  return (
    <>
      <div className={styles.toolbar}>
        {parentIds.length > 0 && (
          <Button
            buttonStyle="secondary"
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
        columns={columns.map((column, position) => ({
          ...column,
          cells: visible.map(({ index, depth, hasChildren }) => {
            const cell = column.cells[index]
            if (position > 0) return cell
            const { id, title } = rows[index]
            const open = !collapsed.has(id)
            const Chevron = open ? ChevronDown : ChevronRight
            return (
              <div
                className={styles.title}
                key={id}
                style={{ '--tree-depth': depth } as CSSProperties}
              >
                {hasChildren ? (
                  <button
                    aria-expanded={open}
                    aria-label={`Show what is under ${title}`}
                    className={styles.toggle}
                    onClick={() => toggle(id)}
                    type="button"
                  >
                    <Chevron aria-hidden size="1.1em" />
                  </button>
                ) : (
                  parentIds.length > 0 && <span className={styles.spacer} />
                )}
                {cell}
              </div>
            )
          }),
        }))}
        rows={visible.map(({ index }) => rows[index])}
        verticalAlign="middle"
      />
    </>
  )
}
