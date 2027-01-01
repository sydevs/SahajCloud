'use client'

import type { Column, PaginatedDocs } from 'payload'

import { FieldLabel, SelectAll, SelectRow, useConfig } from '@payloadcms/ui'
import { type ReactNode, useMemo } from 'react'

import type { StackedColumn } from '@/components/admin/helpers/stackedTable'

import { TreeTable, type TreeTableRow } from './TreeTable'

/** Past this many documents the tree starts collapsed to its top level. */
const OPEN_UP_TO = 50

/**
 * One collection's documents as a tree, drawn from the cells Payload rendered.
 *
 * Payload adds its checkbox column to the table it builds, not to
 * `columnState`, so this adds one too.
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
  /** The id of a document's parent, or null for none. */
  parentOf: (doc: PaginatedDocs['docs'][number]) => null | number | string
}) {
  const { getEntityConfig } = useConfig()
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
          // The heading is a sort control, so the phone layout needs the plain name.
          label: (
            <FieldLabel as="span" label={('label' in field && field.label) || accessor} unstyled />
          ),
        })),
    ],
    [columns, docs, enableRowSelections],
  )

  return (
    <TreeTable
      actions={actions}
      columns={treeColumns}
      rows={rows}
      startCollapsed={docs.length > OPEN_UP_TO}
      // The first column after the checkboxes.
      treeColumn={columns.find(({ active }) => active)?.accessor}
    />
  )
}
