'use client'

import type { Column, PaginatedDocs } from 'payload'

import { getTranslation } from '@payloadcms/translations'
import { SelectAll, SelectRow, useConfig, useTranslation } from '@payloadcms/ui'
import { toWords } from 'payload/shared'
import { type ReactNode, useMemo } from 'react'

import type { StackedColumn } from '@/components/admin/helpers/stackedTable'

import { TreeTable, type TreeTableRow } from './TreeTable'

/**
 * One collection's documents as a tree, drawn from the cells Payload rendered.
 *
 * `columnState` carries no selection column — `renderTable` unshifts that onto
 * the table it builds, not onto the state — so the tree adds it back, and names
 * the column it indents rather than counting to it.
 */
export function DocumentTree({
  actions,
  collectionSlug,
  columns,
  docs,
  enableRowSelections,
  parentOf,
}: {
  actions?: ReactNode
  collectionSlug: string
  columns: Column[]
  docs: PaginatedDocs['docs']
  enableRowSelections?: boolean
  /** Which row this one sits under, wherever the caller read that from. */
  parentOf: (doc: PaginatedDocs['docs'][number]) => null | number | string
}) {
  const { getEntityConfig } = useConfig()
  const { i18n } = useTranslation()
  const useAsTitle = getEntityConfig({ collectionSlug })?.admin?.useAsTitle ?? 'id'

  const rows: TreeTableRow[] = useMemo(
    () =>
      docs.map((doc) => ({
        id: doc.id as number | string,
        parentId: parentOf(doc),
        title: String(doc[useAsTitle] ?? doc.id),
      })),
    [docs, parentOf, useAsTitle],
  )

  const treeColumns: StackedColumn[] = useMemo(
    () => [
      ...(enableRowSelections
        ? [
            {
              accessor: '_select',
              cells: docs.map((doc, row) => <SelectRow key={row} rowData={doc} />),
              heading: <SelectAll />,
            },
          ]
        : []),
      ...columns
        .filter(({ active }) => active)
        .map(({ accessor, field, Heading, renderedCells }) => ({
          accessor,
          cells: renderedCells,
          heading: Heading,
          // The heading is a sort control, so the stacked layout has no text to
          // name each cell by. Payload labels that control the same way.
          label:
            'label' in field && field.label
              ? getTranslation(field.label, i18n)
              : toWords(accessor.split('.').at(-1) ?? accessor),
        })),
    ],
    [columns, docs, enableRowSelections, i18n],
  )

  return (
    <TreeTable
      actions={actions}
      columns={treeColumns}
      rows={rows}
      // Payload's own first column, not the tree's: with row selections on the
      // tree's first is `_select`, and the chevron belongs beside a name.
      treeColumn={columns.find(({ active }) => active)?.accessor ?? ''}
    />
  )
}
