'use client'

import type { ListViewClientProps, PaginatedDocs } from 'payload'

import { DefaultListView, useListDrawerContext, useListQuery } from '@payloadcms/ui'
import { useCallback } from 'react'

import { hasFilter } from './config'
import { DocumentTree } from './DocumentTree'

/**
 * Payload's list view with a tree in place of its table. The header, search,
 * filters, column picker, bulk actions and trash view stay Payload's.
 */
export const TreeList = ({
  parentById,
  ...props
}: ListViewClientProps & {
  /** Each document's parent, read by `TreeListView`. */
  parentById: Record<string, null | number | string>
}) => {
  const { data, query } = useListQuery()
  const { isInDrawer } = useListDrawerContext()
  const parentOf = useCallback(
    (doc: PaginatedDocs['docs'][number]) => parentById[String(doc.id)] ?? null,
    [parentById],
  )

  // Payload's own flat table in a picker drawer, in the trash, and for a search
  // or filter, whose matches a collapsed parent could hide.
  const flat =
    isInDrawer || props.viewType !== 'list' || Boolean(query?.search) || hasFilter(query?.where)

  return (
    <DefaultListView
      {...props}
      Table={
        flat ? (
          props.Table
        ) : (
          <DocumentTree
            collectionSlug={props.collectionSlug}
            columns={props.columnState}
            docs={data?.docs ?? []}
            enableRowSelections={props.enableRowSelections}
            parentOf={parentOf}
          />
        )
      }
    />
  )
}
