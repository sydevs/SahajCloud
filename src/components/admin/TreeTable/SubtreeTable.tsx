'use client'

import type { CollectionSlug, Column, PaginatedDocs, Sort, Where } from 'payload'

import {
  AnimateHeight,
  ChevronIcon,
  DefaultCell,
  FieldLabel,
  ListQueryProvider,
  Pill,
  PillSelector,
  TableColumnsProvider,
  useCellProps,
  useDocumentInfo,
  useServerFunctions,
  useTableColumns,
  useTranslation,
} from '@payloadcms/ui'
import { transformColumnsToPreferences } from 'payload/shared'
import { type ReactNode, useCallback, useEffect, useState } from 'react'

import { LinkButton } from '@/components/admin/helpers/LinkButton'
import { useDrawerLink } from '@/components/admin/helpers/useDrawerLink'

import { TREE_LIMIT } from './config'
import { DocumentTree, type TreeGroup } from './DocumentTree'
import styles from './TreeTable.module.css'

/** ⚠ Payload's `ColumnSelector` renders nothing if imported here (`docs/rules/admin-ui.md`). */
const ColumnPicker = ({ collectionSlug }: { collectionSlug: string }) => {
  const { columns, moveColumn, toggleColumn } = useTableColumns()
  const pills = columns.map(({ accessor, active, field }) => ({
    key: `${collectionSlug}-${accessor}`,
    Label: <FieldLabel label={'label' in field ? field.label : accessor} unstyled />,
    name: accessor,
    selected: active,
  }))

  return (
    <PillSelector
      draggable={{
        onDragEnd: ({ moveFromIndex, moveToIndex }) =>
          void moveColumn({ fromIndex: moveFromIndex, toIndex: moveToIndex }),
      }}
      onClick={({ pill }) => void toggleColumn(pill.name)}
      pills={pills}
    />
  )
}

/** A linked cell that opens its row in a drawer instead of leaving the form. */
const DrawerCell = ({ onOpen }: { onOpen: (id: number) => void }) => {
  const cellProps = useCellProps()
  if (!cellProps) return null
  return (
    <LinkButton onClick={() => onOpen(Number(cellProps.rowData.id))}>
      <DefaultCell {...cellProps} link={false} onClick={undefined} />
    </LinkButton>
  )
}

/**
 * The documents a query finds, as a tree inside a document's tab, with a column
 * picker and sorting. Read from the browser, so a save or a delete in the
 * drawer redraws the tree without reloading the form around it.
 */
export const SubtreeTable = ({
  buttons,
  collectionSlug,
  defaultColumns,
  emptyLabel,
  groups,
  parentOf,
  path,
  sort: defaultSort,
  where,
}: {
  /** Drawn above the table, beside the Columns button. */
  buttons?: ReactNode
  collectionSlug: CollectionSlug
  /** Shown until the reader picks others. The collection's own where absent. */
  defaultColumns?: string[]
  /** Shown when there are no rows. */
  emptyLabel: string
  groups?: TreeGroup[]
  parentOf: (doc: PaginatedDocs['docs'][number]) => null | number | string
  /** The field this table sits on. */
  path: string
  sort?: Sort
  /** ⚠ Keep this stable between renders: a new object reads again. */
  where: Where
}) => {
  const { collectionSlug: parentSlug, id: parentId } = useDocumentInfo()
  const { getTableState } = useServerFunctions()
  const { t } = useTranslation()
  const { Drawer, open } = useDrawerLink(collectionSlug)

  const [table, setTable] = useState<{ columns: Column[]; data: PaginatedDocs }>()
  const [failure, setFailure] = useState<string>()
  const [query, setQuery] = useState<{ columns?: string[]; sort?: Sort }>()
  const [pickerOpen, setPickerOpen] = useState(false)
  const sort = query?.sort ?? defaultSort

  const load = useCallback(async () => {
    const answer = await getTableState({
      collectionSlug,
      columns: transformColumnsToPreferences(query?.columns ?? defaultColumns),
      enableRowSelections: false,
      orderableFieldName: undefined as unknown as string,
      // ⚠ Payload saves the columns and sort under this key. Without it they
      // would overwrite the manager's choices for the collection's own list.
      parent: { collectionSlug: parentSlug as CollectionSlug, id: parentId!, joinPath: path },
      query: { limit: TREE_LIMIT, sort, where },
      tableAppearance: 'condensed',
    })
    // ⚠ A failed read answers rather than throws: nothing, or an error with no `state`.
    if (!answer?.state) {
      setFailure(t('error:unknown'))
      return
    }
    setFailure(undefined)
    setTable({ columns: answer.state, data: answer.data })
  }, [
    collectionSlug,
    defaultColumns,
    getTableState,
    parentId,
    parentSlug,
    path,
    query,
    sort,
    t,
    where,
  ])

  useEffect(() => {
    void load()
  }, [load])

  const reread = () => void load()
  const pickerId = `${path}-columns`
  const hasRows = Boolean(table?.data.docs.length || groups?.length)
  const status = failure ?? (!table ? t('general:loading') : hasRows ? null : emptyLabel)

  return (
    <>
      {table && hasRows ? (
        <ListQueryProvider
          data={table.data}
          modifySearchParams={false}
          onQueryChange={setQuery}
          query={{ limit: TREE_LIMIT, sort }}
        >
          <TableColumnsProvider
            collectionSlug={collectionSlug}
            columnState={table.columns}
            LinkedCellOverride={<DrawerCell onOpen={open} />}
          >
            <AnimateHeight height={pickerOpen ? 'auto' : 0} id={pickerId}>
              <div className={styles.columns}>
                <ColumnPicker collectionSlug={collectionSlug} />
              </div>
            </AnimateHeight>
            <DocumentTree
              actions={
                <>
                  {buttons}
                  <Pill
                    aria-controls={pickerId}
                    aria-expanded={pickerOpen}
                    icon={<ChevronIcon direction={pickerOpen ? 'up' : 'down'} />}
                    onClick={() => setPickerOpen(!pickerOpen)}
                    pillStyle="light"
                    size="small"
                  >
                    {t('general:columns')}
                  </Pill>
                </>
              }
              collectionSlug={collectionSlug}
              columns={table.columns}
              docs={table.data.docs}
              groups={groups}
              parentOf={parentOf}
            />
          </TableColumnsProvider>
        </ListQueryProvider>
      ) : (
        <div className={styles.toolbar}>{buttons}</div>
      )}
      {status && <p className={styles.status}>{status}</p>}
      <Drawer onDelete={reread} onSave={reread} />
    </>
  )
}
