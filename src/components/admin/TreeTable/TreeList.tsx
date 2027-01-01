'use client'

import type { ListViewClientProps, PaginatedDocs } from 'payload'

import { DefaultListView, useListDrawerContext, useListQuery } from '@payloadcms/ui'
import { useCallback } from 'react'

import { DocumentTree } from './DocumentTree'

/**
 * Payload's list view with a tree in place of its table. The header, search,
 * filters, column picker, bulk actions and trash view stay Payload's.
 */
export const TreeList = ({
  parentById,
  ...props
}: ListViewClientProps & {
  /** Each document's parent, or absent where `TreeListView` wants Payload's flat table. */
  parentById?: Record<string, null | number | string>
}) => {
  const { data } = useListQuery()
  // Only the browser knows a list opened in a picker drawer, where a row is for
  // choosing and the flat table knows how.
  const { isInDrawer } = useListDrawerContext()
  const parentOf = useCallback(
    (doc: PaginatedDocs['docs'][number]) => parentById?.[String(doc.id)] ?? null,
    [parentById],
  )

  return (
    <DefaultListView
      {...props}
      Table={
        parentById && !isInDrawer ? (
          <DocumentTree
            collectionSlug={props.collectionSlug}
            columns={props.columnState}
            docs={data?.docs ?? []}
            enableRowSelections={props.enableRowSelections}
            parentOf={parentOf}
          />
        ) : (
          props.Table
        )
      }
    />
  )
}
