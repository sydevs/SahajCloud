'use client'

import type { ListViewClientProps, PaginatedDocs } from 'payload'

import { DefaultListView, useListDrawerContext, useListQuery } from '@payloadcms/ui'
import { useCallback } from 'react'

import { hasFilter } from './config'
import { DocumentTree } from './DocumentTree'

/**
 * A nested collection's list view, with Payload's table drawn as a tree.
 *
 * Only the table is ours: `DefaultListView` renders the header, search,
 * filters, column picker, bulk actions and trash view, and puts our node where
 * its own table went — inside the providers the picker and row selection read.
 *
 * The rows are the page Payload already fetched, so the collection raises its
 * `admin.pagination.defaultLimit` to hold its whole tree.
 */
export const TreeList = ({
  parentById,
  ...props
}: ListViewClientProps & {
  /** Each row's parent, which the list's own read does not select. */
  parentById: Record<string, null | number | string>
}) => {
  const { data, isGroupingBy, query } = useListQuery()
  const { isInDrawer } = useListDrawerContext()
  const parentOf = useCallback(
    (doc: PaginatedDocs['docs'][number]) => parentById[String(doc.id)] ?? null,
    [parentById],
  )

  // Payload's own flat, paged table wherever a tree cannot answer: a search or
  // filter whose matches need parents that do not match, a grouped list drawn
  // one table per group, the trash, and a drawer picking a single document.
  const flat =
    isInDrawer ||
    isGroupingBy ||
    props.viewType !== 'list' ||
    Boolean(query?.search) ||
    hasFilter(query?.where)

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
