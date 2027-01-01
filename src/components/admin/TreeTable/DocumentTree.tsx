'use client'

import type { Column, PaginatedDocs } from 'payload'

import { FieldLabel, SelectAll, SelectRow, useConfig } from '@payloadcms/ui'
import { type ReactNode, useMemo } from 'react'

import type { StackedColumn } from '@/components/admin/helpers/stackedTable'

import { TreeTable, type TreeTableRow } from './TreeTable'

/** Past this many documents the tree starts collapsed to its top level. */
const OPEN_UP_TO = 50

const NO_GROUPS: TreeGroup[] = []

/** A row that is not one of the documents, for some of them to sit under. */
export type TreeGroup = { cell: ReactNode; id: string; title: string }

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
  groups = NO_GROUPS,
  parentOf,
}: {
  actions?: ReactNode
  collectionSlug: string
  columns: Column[]
  docs: PaginatedDocs['docs']
  enableRowSelections?: boolean
  /** Listed first, each filling the tree column alone. */
  groups?: TreeGroup[]
  /** The id of a document's parent or group, or null for none. */
  parentOf: (doc: PaginatedDocs['docs'][number]) => null | number | string
}) {
  const { getEntityConfig } = useConfig()
  const useAsTitle = getEntityConfig({ collectionSlug })?.admin?.useAsTitle ?? 'id'

  const rows: TreeTableRow[] = useMemo(
    () => [
      ...groups.map(({ id, title }) => ({ id, parentId: null, title })),
      ...docs.map((doc) => ({
        id: doc.id as number | string,
        parentId: parentOf(doc),
        title: String(doc[useAsTitle] ?? doc.id),
      })),
    ],
    [docs, groups, parentOf, useAsTitle],
  )

  const treeColumns: StackedColumn[] = useMemo(
    () => [
      ...(enableRowSelections
        ? [
            {
              accessor: '_select',
              cells: [
                ...groups.map(() => null),
                ...docs.map((doc, row) => <SelectRow key={row} rowData={doc} />),
              ],
              heading: <SelectAll />,
            },
          ]
        : []),
      ...columns
        .filter(({ active }) => active)
        .map(({ accessor, field, Heading, renderedCells }, index) => ({
          accessor,
          cells: [...groups.map(({ cell }) => (index === 0 ? cell : null)), ...renderedCells],
          heading: Heading,
          // The heading is a sort control, so the phone layout needs the plain name.
          label: (
            <FieldLabel as="span" label={('label' in field && field.label) || accessor} unstyled />
          ),
        })),
    ],
    [columns, docs, enableRowSelections, groups],
  )

  return (
    <TreeTable
      actions={actions}
      columns={treeColumns}
      rows={rows}
      startCollapsed={rows.length > OPEN_UP_TO}
      // The first column after the checkboxes.
      treeColumn={columns.find(({ active }) => active)?.accessor}
    />
  )
}
