'use client'

import type { Column, PaginatedDocs, Sort, UIFieldClientComponent, Where } from 'payload'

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
import {
  fieldIsHiddenOrDisabled,
  fieldIsID,
  transformColumnsToPreferences,
  transformColumnsToSearchParams,
} from 'payload/shared'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { linkButtonClass } from '@/components/admin/helpers/LinkButton'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { useDrawerLink } from '@/components/admin/helpers/useDrawerLink'
import { NewChildDocumentButton } from '@/components/admin/NewChildDocumentButton'
import { relationId } from '@/lib/utilities/relationId'

import { subtreeWhere, type TreeTableTab } from './config'
import { DocumentTree } from './DocumentTree'
import styles from './TreeTable.module.css'

/**
 * How many descendants one tab draws.
 * shortcut: a larger subtree is cut off, raise it when a region holds one.
 */
const SUBTREE_LIMIT = 500

/**
 * ⚠ **Payload's `ColumnSelector` is not reachable from here.** It is not in
 * `@payloadcms/ui`'s barrel, and at `@payloadcms/ui/elements/…` it resolves a
 * second copy of the table-columns context: it reads no columns and renders
 * nothing, silently. Everything it needs is in the context already.
 */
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
 * Every descendant of this document, as a tree, with the column picker and the
 * sorting of the collection's own list. Read from the browser, so a save or a
 * delete in the drawer redraws the tree without reloading the form around it.
 */
const TreeTableField: UIFieldClientComponent = ({ field, path }) => {
  // Memoized on the serialized declaration, which the client config holds by
  // reference: a fresh object here would reload the tree on every render.
  const tab = useMemo(() => field.admin?.custom as TreeTableTab, [field.admin?.custom])
  const { collectionSlug, emptyLabel, levelField, newChildren, parentField, sort } = tab
  const { id, savedDocumentData } = useDocumentInfo()
  const { getTableState } = useServerFunctions()
  const { t } = useTranslation()
  const { Drawer, open } = useDrawerLink(collectionSlug)

  const [columnState, setColumnState] = useState<Column[]>()
  const [data, setData] = useState<PaginatedDocs>()
  const [failure, setFailure] = useState<string>()
  const [query, setQuery] = useState<{ columns?: string[]; sort?: Sort }>()
  const [pickerOpen, setPickerOpen] = useState(false)

  const subtree = useMemo<Where>(() => subtreeWhere(tab, id!), [tab, id])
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
      // Keyed on this tab, so its saved columns are not the collection list's.
      parent: { collectionSlug, id: id!, joinPath: path },
      query: { limit: SUBTREE_LIMIT, sort: query?.sort ?? sort, where: subtree },
      tableAppearance: 'condensed',
    })
    // ⚠ The server function answers `undefined` for a thrown call and `null`
    // for an unauthorized one, so the failure branch is unreachable unguarded.
    if (!answer?.state) {
      setFailure((answer && 'message' in answer && answer.message) || t('error:unknown'))
      return
    }
    setFailure(undefined)
    setColumnState(answer.state)
    setData(answer.data)
  }, [collectionSlug, getTableState, id, path, query, sort, subtree, t])

  // ⚠ The tab's own `condition` starts with `hideUntilCreated`, so the field
  // never renders on a create form: `id` is always a saved document's.
  useEffect(() => {
    void load()
  }, [load])

  const reread = () => void load()
  const level = savedDocumentData?.[levelField]
  const actions = (
    <>
      {newChildren
        // ⚠ The stored level, not the form's: a child created here names this id
        // as its `parent`, which that field's `filterOptions` admits only against
        // the level the row holds — never against an unsaved change to it.
        .filter(({ under }) => under.some((one) => one === level))
        .map(({ label, params }) => (
          <NewChildDocumentButton
            collectionSlug={collectionSlug}
            key={label}
            label={label}
            params={params}
            parentId={id!}
          />
        ))}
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

  // One status line answers every state but a drawn tree: loading, a refused
  // read, and a subtree with nothing in it.
  const status =
    !columnState || !data ? (failure ?? t('general:loading')) : data.docs.length ? null : emptyLabel

  // A cut subtree otherwise reads as a missing city, with nothing to say so.
  const cut =
    data && data.totalDocs > SUBTREE_LIMIT
      ? `Showing the first ${SUBTREE_LIMIT} of ${data.totalDocs}.`
      : null

  const body =
    status === null ? (
      <ListQueryProvider
        data={data!}
        modifySearchParams={false}
        onQueryChange={setQuery}
        query={{
          // Payload's own spelling, which marks an inactive column with a `-`.
          columns: transformColumnsToSearchParams(columnState!),
          limit: SUBTREE_LIMIT,
          sort: query?.sort ?? sort,
        }}
      >
        <TableColumnsProvider
          collectionSlug={collectionSlug}
          columnState={columnState!}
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
            columns={columnState!}
            docs={data!.docs}
            parentOf={parentOf}
          />
        </TableColumnsProvider>
      </ListQueryProvider>
    ) : (
      <>
        <div className={styles.toolbar}>{actions}</div>
        <p className={styles.status}>{status}</p>
      </>
    )

  return (
    <div className="field-type" id={fieldId(path)} style={mergeFieldStyles(field.admin)}>
      {body}
      {cut && <p className={styles.status}>{cut}</p>}
      <Drawer onDelete={reread} onSave={reread} />
    </div>
  )
}

export default TreeTableField
