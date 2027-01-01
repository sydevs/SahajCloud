'use client'

import type { CollectionSlug, Column, PaginatedDocs, Sort, UIFieldClientComponent } from 'payload'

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
  useConfig,
  useDocumentInfo,
  useServerFunctions,
  useTableColumns,
  useTranslation,
} from '@payloadcms/ui'
import {
  fieldIsHiddenOrDisabled,
  fieldIsID,
  transformColumnsToPreferences,
  transformColumnsToSearchParams,
} from 'payload/shared'
import { useCallback, useEffect, useState } from 'react'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { linkButtonClass } from '@/components/admin/helpers/LinkButton'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { useDrawerLink } from '@/components/admin/helpers/useDrawerLink'
import { NewChildDocumentButton } from '@/components/admin/NewChildDocumentButton'
import { relationId } from '@/lib/utilities/relationId'

import { subtreeWhere, TREE_LIMIT, type TreeListConfig, type TreeTableTab } from './config'
import { DocumentTree } from './DocumentTree'
import styles from './TreeTable.module.css'

/** ⚠ Payload's `ColumnSelector` renders nothing if imported here (`docs/rules/admin-ui.md`). */
const ColumnPicker = ({ collectionSlug }: { collectionSlug: string }) => {
  const { columns, moveColumn, toggleColumn } = useTableColumns()
  const pills = (columns ?? [])
    .filter(
      ({ field }) =>
        (!fieldIsHiddenOrDisabled(field) || fieldIsID(field)) && !field?.admin?.disableListColumn,
    )
    .map(({ accessor, active, field }) => ({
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
  // ⚠ `DefaultCell` draws a `<button>` for an `onClick`, which is what a drawer
  // trigger must be: with unsaved edits Payload's leave guard catches a click on
  // any `<a href>` first.
  return (
    <DefaultCell
      {...cellProps}
      className={linkButtonClass}
      link={false}
      onClick={() => onOpen(Number(cellProps.rowData.id))}
    />
  )
}

/**
 * Every descendant of this document as a tree, with a column picker and
 * sorting. Read from the browser, so a save or a delete in the drawer redraws
 * the tree without reloading the form around it.
 */
const TreeTableField: UIFieldClientComponent = ({ field, path }) => {
  const tab = field.admin?.custom as TreeTableTab
  const { emptyLabel, levelField, newChildren, sort } = tab
  const { collectionSlug: documentSlug, id, savedDocumentData } = useDocumentInfo()
  const collectionSlug = documentSlug as CollectionSlug
  const { getEntityConfig } = useConfig()
  const { parentField } = (getEntityConfig({ collectionSlug }).admin.custom as TreeListConfig).tree
  const { getTableState } = useServerFunctions()
  const { t } = useTranslation()
  const { Drawer, open } = useDrawerLink(collectionSlug)

  const [table, setTable] = useState<{ columns: Column[]; data: PaginatedDocs }>()
  const [failure, setFailure] = useState<string>()
  const [query, setQuery] = useState<{ columns?: string[]; sort?: Sort }>()
  const [pickerOpen, setPickerOpen] = useState(false)

  const parentOf = useCallback(
    (doc: PaginatedDocs['docs'][number]) => relationId(doc[parentField]),
    [parentField],
  )

  const load = useCallback(async () => {
    const answer = await getTableState({
      collectionSlug,
      columns: transformColumnsToPreferences(query?.columns),
      enableRowSelections: false,
      orderableFieldName: undefined as unknown as string,
      // ⚠ Payload saves the columns and sort under this key. Without it they
      // would overwrite the manager's choices for the collection's own list.
      parent: { collectionSlug, id: id!, joinPath: path },
      query: { limit: TREE_LIMIT, sort: query?.sort ?? sort, where: subtreeWhere(tab, id!) },
      tableAppearance: 'condensed',
    })
    // ⚠ The server function answers `undefined` for a thrown call and `null`
    // for an unauthorized one, so the failure branch is unreachable unguarded.
    if (!answer?.state) {
      setFailure((answer && 'message' in answer && answer.message) || t('error:unknown'))
      return
    }
    setFailure(undefined)
    setTable({ columns: answer.state, data: answer.data })
  }, [collectionSlug, getTableState, id, path, query, sort, t, tab])

  // ⚠ The tab's own `condition` starts with `hideUntilCreated`, so the field
  // never renders on a create form: `id` is always a saved document's.
  useEffect(() => {
    void load()
  }, [load])

  const reread = () => void load()
  const level = savedDocumentData?.[levelField]
  // ⚠ The stored level, not the form's: a new child is checked against its
  // parent's stored level, never an unsaved change to it.
  const newButtons = newChildren
    .filter(({ under }) => under.some((one) => one === level))
    .map(({ label, params }) => (
      <NewChildDocumentButton
        collectionSlug={collectionSlug}
        key={label}
        label={label}
        params={params}
        parentId={id!}
      />
    ))
  const actions = (
    <>
      {newButtons}
      <Pill
        aria-controls={`${path}-columns`}
        aria-expanded={pickerOpen}
        icon={<ChevronIcon direction={pickerOpen ? 'up' : 'down'} />}
        onClick={() => setPickerOpen(!pickerOpen)}
        pillStyle="light"
        size="small"
      >
        {t('general:columns')}
      </Pill>
    </>
  )

  const hasRows = Boolean(table?.data.docs.length)
  const status = failure ?? (!table ? t('general:loading') : hasRows ? null : emptyLabel)

  return (
    <div className="field-type" id={fieldId(path)} style={mergeFieldStyles(field.admin)}>
      {table && hasRows ? (
        <ListQueryProvider
          data={table.data}
          modifySearchParams={false}
          onQueryChange={setQuery}
          query={{
            // Payload's own spelling, which marks an inactive column with a `-`.
            columns: transformColumnsToSearchParams(table.columns),
            limit: TREE_LIMIT,
            sort: query?.sort ?? sort,
          }}
        >
          <TableColumnsProvider
            collectionSlug={collectionSlug}
            columnState={table.columns}
            LinkedCellOverride={<DrawerCell onOpen={open} />}
          >
            <AnimateHeight height={pickerOpen ? 'auto' : 0} id={`${path}-columns`}>
              <div className={styles.columns}>
                <ColumnPicker collectionSlug={collectionSlug} />
              </div>
            </AnimateHeight>
            <DocumentTree
              actions={actions}
              collectionSlug={collectionSlug}
              columns={table.columns}
              docs={table.data.docs}
              parentOf={parentOf}
            />
          </TableColumnsProvider>
        </ListQueryProvider>
      ) : (
        <div className={styles.toolbar}>{newButtons}</div>
      )}
      {status && <p className={styles.status}>{status}</p>}
      <Drawer onDelete={reread} onSave={reread} />
    </div>
  )
}

export default TreeTableField
