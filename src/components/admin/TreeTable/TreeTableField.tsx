'use client'

import type {
  CollectionSlug,
  Column,
  PaginatedDocs,
  Sort,
  UIFieldClientComponent,
  Where,
} from 'payload'

import {
  AnimateHeight,
  ChevronIcon,
  DefaultCell,
  ListQueryProvider,
  Pill,
  TableColumnsProvider,
  useCellProps,
  useDocumentInfo,
  useServerFunctions,
  useTranslation,
} from '@payloadcms/ui'
import { ColumnSelector } from '@payloadcms/ui/elements/ColumnSelector'
import { transformColumnsToPreferences } from 'payload/shared'
import { useCallback, useEffect, useMemo, useState } from 'react'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { useDrawerLink } from '@/components/admin/helpers/useDrawerLink'
import { NewChildDocumentButton } from '@/components/admin/NewChildDocumentButton'

import { DocumentTree, type DocumentTreeConfig } from './DocumentTree'
import styles from './TreeTable.module.css'

/**
 * A tab listing one collection's subtree, declared on the `ui` field's
 * `admin.custom`. Payload serializes that, so every value here is data.
 */
export type TreeTableTab = DocumentTreeConfig & {
  collectionSlug: CollectionSlug
  /** The field matching every descendant — `breadcrumbs.doc` on a nested collection. */
  descendantsField: string
  /** The words shown when the subtree is empty. */
  emptyLabel: string
  /** The field whose stored value decides which "New …" buttons show. */
  levelField?: string
  newChildren?: { label: string; params?: Record<string, string>; under?: string[] }[]
  sort?: Sort
  /** Narrows the subtree — to the levels this tab lists, say. */
  where?: Where
}

/**
 * How many descendants one tab draws.
 * shortcut: a larger subtree is cut off, raise it when a region holds one.
 */
const SUBTREE_LIMIT = 500

/** A linked cell that opens its row in a drawer instead of leaving the form. */
const DrawerCell = ({ onOpen }: { onOpen: (id: number) => void }) => {
  const cellProps = useCellProps()
  if (!cellProps) return null
  // ⚠ `DefaultCell` draws a `<button>` for an `onClick`, which is what a drawer
  // trigger must be: with unsaved edits Payload's leave guard catches a click on
  // any `<a href>` first.
  return (
    <DefaultCell {...cellProps} link={false} onClick={() => onOpen(Number(cellProps.rowData.id))} />
  )
}

/**
 * Every descendant of this document, as a tree, with the column picker and the
 * sorting of the collection's own list.
 *
 * The cells are Payload's: `getTableState` renders them on the server under the
 * reader's own access, as a relationship table's are, and the providers around
 * them are what the headings sort through and the picker writes to. Read from
 * the browser, so a save or a delete in the drawer redraws the tree without
 * reloading the form around it.
 */
const TreeTableField: UIFieldClientComponent = ({ field, path }) => {
  const {
    collectionSlug,
    descendantsField,
    emptyLabel,
    levelField,
    newChildren,
    parentField,
    sort,
    where,
  } = (field.admin?.custom ?? {}) as TreeTableTab
  const { id, savedDocumentData } = useDocumentInfo()
  const { getTableState } = useServerFunctions()
  const { t } = useTranslation()
  const { Drawer, open } = useDrawerLink(collectionSlug)

  const [columnState, setColumnState] = useState<Column[]>()
  const [data, setData] = useState<PaginatedDocs>()
  const [failure, setFailure] = useState<string>()
  const [query, setQuery] = useState<{ columns?: string[]; sort?: Sort }>()
  const [pickerOpen, setPickerOpen] = useState(false)

  const subtree = useMemo<Where>(
    () => ({
      and: [
        { [descendantsField]: { equals: id } },
        // A breadcrumb trail ends with the document itself, so its own row matches too.
        { id: { not_equals: id } },
        ...(where ? [where] : []),
      ],
    }),
    [descendantsField, id, where],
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
    if (!answer.state) {
      setFailure('message' in answer ? answer.message : t('error:unknown'))
      return
    }
    setFailure(undefined)
    setColumnState(answer.state)
    setData(answer.data)
  }, [collectionSlug, getTableState, id, path, query, sort, subtree, t])

  useEffect(() => {
    if (id) void load()
  }, [id, load])

  const reread = () => void load()
  const level = levelField === undefined ? undefined : savedDocumentData?.[levelField]
  const actions =
    id === null || id === undefined ? undefined : (
      <>
        {(newChildren ?? [])
          // ⚠ The stored level, not the form's: a child created here names this id
          // as its `parent`, which that field's `filterOptions` admits only against
          // the level the row holds — never against an unsaved change to it.
          .filter(({ under }) => !under || under.some((one) => one === level))
          .map(({ label, params }) => (
            <NewChildDocumentButton
              collectionSlug={collectionSlug}
              key={label}
              label={label}
              params={params}
              parentId={id}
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

  const body =
    columnState && data ? (
      <ListQueryProvider
        data={data}
        modifySearchParams={false}
        onQueryChange={setQuery}
        query={{
          columns: transformColumnsToPreferences(columnState)?.map(({ accessor }) => accessor),
          limit: SUBTREE_LIMIT,
          sort: query?.sort ?? sort,
        }}
      >
        <TableColumnsProvider
          collectionSlug={collectionSlug}
          columnState={columnState}
          LinkedCellOverride={<DrawerCell onOpen={open} />}
        >
          <AnimateHeight height={pickerOpen ? 'auto' : 0} id={`${path}-columns`}>
            <div className={styles.columns}>
              <ColumnSelector collectionSlug={collectionSlug} />
            </div>
          </AnimateHeight>
          {data.docs.length > 0 ? (
            <DocumentTree
              actions={actions}
              collectionSlug={collectionSlug}
              columns={columnState}
              docs={data.docs}
              parentField={parentField}
            />
          ) : (
            <>
              <div className={styles.toolbar}>{actions}</div>
              <p className={styles.status}>{emptyLabel}</p>
            </>
          )}
        </TableColumnsProvider>
      </ListQueryProvider>
    ) : (
      <>
        <div className={styles.toolbar}>{actions}</div>
        <p className={styles.status}>{failure ?? t('general:loading')}</p>
      </>
    )

  return (
    <div className="field-type" id={fieldId(path)} style={mergeFieldStyles(field.admin)}>
      {body}
      <Drawer onDelete={reread} onSave={reread} />
    </div>
  )
}

export default TreeTableField
