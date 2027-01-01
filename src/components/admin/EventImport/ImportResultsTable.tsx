'use client'

import type { StaticLabel } from 'payload'
import type { CSSProperties } from 'react'

import {
  Button,
  CheckboxInput,
  ConfirmationModal,
  FieldDescription,
  FieldLabel,
  toast,
  useConfig,
  useDocumentDrawer,
  useLocale,
  useModal,
  useTranslation,
} from '@payloadcms/ui'
import { formatDate } from '@payloadcms/ui/shared'
import { useRouter } from 'next/navigation'
import { useState } from 'react'

import { importTreeLines, type RegionResultRow, type ResultRow } from './importTree'
import { LinkButton } from '../helpers/LinkButton'
import { refusalMessages, sendJson } from '../helpers/payloadApi'
import { useDrawerLink } from '../helpers/useDrawerLink'
import { TreeTable, type TreeTableRow } from '../TreeTable'

import './styles.css'

/** The end of the missing-city refusal, which the page turns into a link. */
const CREATE_IT = 'create it first'

/** Said of the cities the run created, where it made any. */
const CREATED_CITIES =
  'A city the import created is named as Mapbox names the town. Rename one, or delete it once its classes are gone, from its own page.'

/** Why an approximately placed class takes no checkbox. */
const APPROXIMATE =
  'Placed near the address, not at the building — open the class and check the map pin'

const CONFIRM_MODAL = 'event-import-confirm'

const classes = (count: number) => `${count} draft ${count === 1 ? 'class' : 'classes'}`

/**
 * A first line with quieter lines beneath it.
 *
 * Named for the lines, not for stacking: this table is a `StackedTable`, where
 * stacking is what the whole row does under 700px (#1151).
 */
const lines = (parts: readonly React.ReactNode[]) =>
  parts.length > 1 ? (
    <span className="event-import__details">
      {parts.map((part, index) => (
        <span key={index}>{part}</span>
      ))}
    </span>
  ) : (
    parts[0]
  )

/**
 * Every row of an import under the city it was filed in, coloured by what
 * became of it. The created drafts' checkboxes drive the toolbar: publish the
 * ticked ones, delete the unticked ones. Both go through the REST API as the
 * signed-in manager, so their own access to each class decides what is allowed.
 *
 * ⚠ **Not Payload's `RelationshipTable`.** That table lists one collection's
 * documents, and half these rows — the skipped ones — never became a document.
 * That is also why the tree is keyed by the file's own rows rather than by ids.
 *
 * ⚠ **The row colour rides on the row's `data-id`** (`styles.css`), the one
 * per-row hook Payload's `Table` renders, which is why each id leads with its status.
 */
export const ImportResultsTable: React.FC<{
  description: string
  importId: number | string
  label: StaticLabel | undefined
  path: string
  /** The city regions the run created, each a parent row over its classes. */
  regions: RegionResultRow[]
  rows: ResultRow[]
  /** The skipped rows as a file to fix and upload again, or null for none. */
  skippedCsv: null | string
  /** The field's merged styles: this component owns the `field-type` root. */
  style: CSSProperties
  targetId: null | number
}> = ({ description, importId, label, path, regions, rows, skippedCsv, style, targetId }) => {
  const { config } = useConfig()
  const locale = useLocale()
  const { i18n } = useTranslation()
  const { openModal } = useModal()
  const router = useRouter()
  const refresh = () => router.refresh()

  // Every draft the import still holds, which Clean Up reaches when unticked.
  // The tickable ones exclude an approximately placed draft: that is published
  // from its own page, once its pin is checked.
  const allDrafts = rows.filter((row) => row.status === 'draft' && row.eventId)
  const drafts = allDrafts.flatMap((row) => (row.approximate ? [] : [row.eventId!]))
  // Nothing is ticked until the volunteer has looked: Publish starts at zero.
  const [checked, setChecked] = useState<ReadonlySet<number>>(new Set())
  const toPublish = drafts.filter((id) => checked.has(id))
  const toDelete = allDrafts.flatMap((row) => (checked.has(row.eventId!) ? [] : [row.eventId!]))
  const allTicked = drafts.length > 0 && toPublish.length === drafts.length
  const toggleAll = () => setChecked(new Set(allTicked ? [] : drafts))
  const skipped = rows.filter((row) => row.status === 'duplicate' || row.status === 'error').length

  const eventDrawer = useDrawerLink('events')
  const managerDrawer = useDrawerLink('managers')
  const regionDrawer = useDrawerLink('regions')
  // A create drawer for the city region a skipped row needed, under the target.
  // The location is left for the volunteer to search: the field shows a bare
  // Mapbox id as its label, and searching the name lands on the same place.
  const [newCity, setNewCity] = useState<Record<string, unknown>>()
  const [RegionDrawer, , { openDrawer: openRegionDrawer }] = useDocumentDrawer({
    collectionSlug: 'regions',
  })

  const [action, setAction] = useState<'clean-up' | 'publish'>('publish')
  const publishing = action === 'publish'
  const confirm = (next: typeof action) => {
    setAction(next)
    openModal(CONFIRM_MODAL)
  }

  const toggle = (id: number) =>
    setChecked((current) => {
      const next = new Set(current)
      if (!next.delete(id)) next.add(id)
      return next
    })

  /** Only drafts this import created, in the admin locale (#701): a stale page touches nothing else. */
  const act = async () => {
    const ids = publishing ? toPublish : toDelete
    const query = `where[and][0][id][in]=${ids.join(',')}&where[and][1][importBatch][equals]=${importId}&where[and][2][_status][equals]=draft`
    const response = await sendJson(
      `${config.serverURL}${config.routes.api}/events?${query}&depth=0&locale=${locale.code}`,
      {
        method: publishing ? 'PATCH' : 'DELETE',
        ...(publishing ? { body: { _status: 'published' } } : {}),
      },
    )
    const errors = refusalMessages(response.body)
    const done = ((response.body as { docs?: unknown[] } | null)?.docs ?? []).length
    if (done)
      toast.success(
        `${done} ${done === 1 ? 'class' : 'classes'} ${publishing ? 'published' : 'deleted'}.`,
      )
    for (const error of errors) toast.error(error)
    if (!response.ok && errors.length === 0) toast.error('The change could not be made.')
    refresh()
  }

  const download = () => {
    const link = document.createElement('a')
    link.href = `data:text/csv;charset=utf-8,${encodeURIComponent(skippedCsv ?? '')}`
    link.download = 'sahaj-atlas-skipped-lines.csv'
    link.click()
  }

  const when = (iso: null | string) =>
    iso ? ` ${formatDate({ date: iso, i18n, pattern: 'MMM d, h:mm a' })}` : ''

  const eventLink = (id: number, text: string) => (
    <eventDrawer.Trigger id={id}>{text || 'Untitled'}</eventDrawer.Trigger>
  )

  const statusOf = (row: ResultRow): React.ReactNode => {
    switch (row.status) {
      case 'published':
        return lines([
          `Published${when(row.at)}`,
          ...(row.unverified ? ['Listed as unverified because the class has no manager'] : []),
          ...(row.approximate ? [APPROXIMATE] : []),
        ])
      case 'draft':
        return lines([
          `Created${when(row.at)}`,
          ...(row.approximate ? [`${APPROXIMATE} before publishing`] : []),
        ])
      case 'removed':
        return 'Deleted after the import'
      case 'error': {
        const error = row.error ?? ''
        const city = row.missingCity
        if (!city || targetId === null || !error.endsWith(CREATE_IT)) return `Error: ${error}`
        return (
          <>
            {`Error: ${error.slice(0, -CREATE_IT.length)}`}
            <LinkButton
              onClick={() => {
                setNewCity({ level: 'city', label: city.name, parent: targetId })
                openRegionDrawer()
              }}
            >
              {CREATE_IT}
            </LinkButton>
          </>
        )
      }
      case 'duplicate': {
        const { event, row: earlier } = row.duplicateOf ?? {}
        if (event) return <>Duplicate of {eventLink(event.id, event.title)}</>
        if (earlier) return `Duplicate of row ${earlier} in this file`
        return 'Duplicate of a class that has since been deleted'
      }
    }
  }

  const pill = (text: string, onClick: () => void, disabled = false) => (
    <Button buttonStyle="pill" disabled={disabled} margin={false} onClick={onClick} size="small">
      {text}
    </Button>
  )

  const treeLines = importTreeLines(rows, regions)

  const treeRows: TreeTableRow[] = treeLines.map(({ cityId, name, row }) =>
    row
      ? { id: `${row.status}-${row.row}`, parentId: cityId, title: row.title || 'Untitled' }
      : { id: cityId, parentId: null, title: name || 'No city' },
  )

  /** A column's cells: what a city's row shows, then what a class's row shows. */
  const cells = (
    city: (line: { city?: RegionResultRow; name: string }) => React.ReactNode,
    row: (row: ResultRow) => React.ReactNode,
  ) => treeLines.map((line) => (line.row ? row(line.row) : city(line)))

  return (
    <div className="field-type event-import__results" style={style}>
      <div className="event-import__results-header">
        <FieldLabel label={label} />
      </div>
      <TreeTable
        actions={
          <div className="event-import__results-actions">
            {allDrafts.length > 0 && (
              <>
                {/* The table's own select-all sits in its header row, which the
                    stacked phone layout hides, so the phone is given one here. */}
                {drafts.length > 0 && (
                  <span className="event-import__select-all">
                    {pill(
                      allTicked ? 'Clear selection' : `Select all (${drafts.length})`,
                      toggleAll,
                    )}
                  </span>
                )}
                {pill(`Publish (${toPublish.length})`, () => confirm('publish'), !toPublish.length)}
                {pill(`Clean Up (${toDelete.length})`, () => confirm('clean-up'), !toDelete.length)}
              </>
            )}
            {skipped > 0 && pill(`Download Skipped Rows (${skipped})`, download)}
          </div>
        }
        columns={[
          ...(drafts.length
            ? [
                {
                  accessor: 'select',
                  cells: cells(
                    () => null,
                    ({ approximate, eventId, status }) =>
                      status === 'draft' && eventId && !approximate ? (
                        <CheckboxInput
                          checked={checked.has(eventId)}
                          key={eventId}
                          onToggle={() => toggle(eventId)}
                        />
                      ) : null,
                  ),
                  heading: (
                    <CheckboxInput
                      checked={allTicked}
                      onToggle={toggleAll}
                      partialChecked={toPublish.length > 0 && !allTicked}
                    />
                  ),
                },
              ]
            : []),
          {
            accessor: 'row',
            cells: cells(
              () => null,
              ({ row }) => row,
            ),
            heading: 'Row',
          },
          {
            accessor: 'title',
            cells: cells(
              ({ city, name }) =>
                city && !city.removed ? (
                  <regionDrawer.Trigger id={city.id}>{name}</regionDrawer.Trigger>
                ) : (
                  name
                ),
              ({ eventId, title }) => (eventId ? eventLink(eventId, title) : title || '—'),
            ),
            heading: 'City and class',
          },
          {
            accessor: 'details',
            cells: cells(
              ({ city }) =>
                city ? lines([`Filed under ${city.parentName}`, classes(city.classes)]) : null,
              // The city is the row above, so a class names only its schedule.
              ({ schedule }) => schedule,
            ),
            heading: 'Details',
            label: 'Details',
          },
          {
            accessor: 'manager',
            cells: cells(
              () => null,
              ({ manager, row }) =>
                manager?.id !== undefined ? (
                  <managerDrawer.Trigger id={manager.id} key={row}>
                    {manager.name}
                  </managerDrawer.Trigger>
                ) : (
                  (manager?.name ?? '—')
                ),
            ),
            heading: 'Manager',
            label: 'Manager',
          },
          {
            accessor: 'status',
            cells: cells(
              ({ city }) =>
                city
                  ? city.removed
                    ? 'Deleted after the import'
                    : 'Created by this import'
                  : null,
              statusOf,
            ),
            heading: 'Status',
            label: 'Status',
          },
        ]}
        rows={treeRows}
        treeColumn={drafts.length ? 2 : 1}
      />
      <FieldDescription
        description={regions.length > 0 ? `${description} ${CREATED_CITIES}` : description}
        path={path}
      />
      <eventDrawer.Drawer onDelete={refresh} onSave={refresh} />
      <managerDrawer.Drawer onSave={refresh} />
      <regionDrawer.Drawer onDelete={refresh} onSave={refresh} />
      <RegionDrawer
        initialData={newCity}
        onSave={() => {
          toast.success('City created. Upload the skipped rows again to import its classes.')
          refresh()
        }}
      />
      <ConfirmationModal
        body={
          publishing
            ? `Publish ${classes(toPublish.length)}? They appear in the Atlas straight away.`
            : `Delete ${classes(toDelete.length)} that ${toDelete.length === 1 ? 'is' : 'are'} not ticked, including any placed only near the address? This cannot be undone.`
        }
        confirmLabel={
          publishing ? `Publish (${toPublish.length})` : `Clean Up (${toDelete.length})`
        }
        heading={publishing ? 'Publish classes' : 'Clean up drafts'}
        modalSlug={CONFIRM_MODAL}
        onConfirm={act}
      />
    </div>
  )
}
