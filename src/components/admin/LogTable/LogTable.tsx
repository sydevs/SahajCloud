'use client'

import type { ArrayFieldClient, ArrayFieldClientComponent } from 'payload'

import { Drawer, FieldDescription, FieldLabel, useDrawerSlug, useModal } from '@payloadcms/ui'
import { toWords } from 'payload/shared'
import React, { useState } from 'react'

import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import type { LogCell, LogColumn, LogEntry } from '@/fields/logField'
import { asLog } from '@/fields/logField'
import { formatDateTime, readerZone } from '@/lib/datetime'

import { StackedTable } from '../helpers/stackedTable'
import { useLogValue } from '../helpers/useLogValue'

// The row cursor has to be a stylesheet rule: it belongs on a `<tr>` this component never renders.
import './styles.css'

/**
 * The renderer for every {@link logField}: what happened to this document, and when.
 *
 * Only `cells` renders as columns; the rest of an entry is machine data a job reads back, and
 * rendering it turned the verification log into fourteen columns of raw enum values. Clicking a
 * row opens the whole entry as JSON instead.
 */
const LogTable: ArrayFieldClientComponent = ({ field, path }) => {
  const { name, label, admin } = field as ArrayFieldClient
  const value = useLogValue(path)

  // Newest first: a manager opening a document is asking about the last thing
  // that happened. The stored order stays chronological — that's the end the
  // cap trims from.
  const entries = [...asLog(value)].sort((a, b) => b.at.localeCompare(a.at))
  // The columns are the field's, declared by `logField` in `admin.custom`, so one component
  // serves a verification cycle and a registrant's mail without either being flattened into
  // the other's shape. With none declared it falls back to the union of the entries' `cells`:
  // a log whose newest entry is a cancellation would otherwise drop the recipient column.
  const declared = admin?.custom?.columns as LogColumn[] | undefined
  const columns = declared?.length ? declared : derivedColumns(entries)

  // A click, not a hover panel or a trailing ⋯ column: the column sat at the far right of the
  // table's horizontal scroll and went unreachable on a narrow window, and the panel opened and
  // closed as the pointer crossed the table. Payload's own `Drawer` handles the overlay, focus
  // trap and dismissal.
  const [selected, setSelected] = useState<number | null>(null)
  const drawerSlug = useDrawerSlug('log-entry')
  const { openModal } = useModal()

  /**
   * Resolve the clicked row and open its entry.
   *
   * By position within `<tbody>`, which also excludes the header row. Reading Payload's `data-id`
   * instead is a silent no-op the day that attribute is renamed; row order is inherent to a table.
   * The stacked phone layout moves no element, so the same walk resolves a row there.
   */
  const openRow = (target: EventTarget | null) => {
    const row = (target as HTMLElement | null)?.closest?.('tr')
    const body = row?.parentElement
    if (!row || body?.tagName !== 'TBODY') return
    const index = Array.prototype.indexOf.call(body.children, row)
    if (index < 0 || index >= entries.length) return
    setSelected(index)
    openModal(drawerSlug)
  }

  return (
    <div className="field-type array-field read-only" style={mergeFieldStyles(field.admin)}>
      <FieldLabel label={label} />
      <div className="field-type__wrap">
        {entries.length === 0 ? (
          <div style={emptyStyle}>Nothing recorded yet.</div>
        ) : (
          // Not a control: the row's one tab stop is the focusable cell below,
          // which this listener reads the row from.
          // eslint-disable-next-line jsx-a11y/no-static-element-interactions
          <div
            className="log-table"
            // One delegated listener rather than per-cell handlers: it covers
            // the whole row including its padding, and needs no extra markup
            // inside Payload's cells.
            onClick={(event) => openRow(event.target)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') openRow(event.target)
            }}
          >
            <StackedTable
              appearance="condensed"
              rows={entries.map((_, index) => ({ id: index }))}
              columns={[
                {
                  accessor: 'when',
                  // The one tab stop per row — the keyboard's way in.
                  cells: entries.map((entry, index) => (
                    <span key={index} tabIndex={0} style={focusableStyle}>
                      {formatDateTime(entry.at, readerZone()) || entry.at}
                    </span>
                  )),
                  heading: 'When',
                },
                ...columns.map((column) => ({
                  accessor: column.key,
                  cells: entries.map((entry, index) => (
                    <CellView key={index} cell={entry.cells?.[column.key]} />
                  )),
                  heading: column.label ?? toWords(column.key),
                })),
              ]}
            />
            {/*
              Mounted unconditionally, which is what makes it *slide*. The Drawer seeds
              `animateIn` from `modalState[slug].isOpen` at mount and adds `drawer--is-open` in a
              layout effect, so one mounted while already open has the class on its first paint
              and no transition to play. It returns null until opened, so this costs nothing.
            */}
            <Drawer slug={drawerSlug} title="Activity entry">
              {selected === null ? null : (
                <pre style={jsonStyle}>{JSON.stringify(entries[selected], null, 2)}</pre>
              )}
            </Drawer>
          </div>
        )}
      </div>
      <FieldDescription description={admin?.description} path={name} />
    </div>
  )
}

/** Fallback when the field declares none: every cell key, first-seen order. */
function derivedColumns(entries: LogEntry[]): LogColumn[] {
  const keys: string[] = []
  for (const entry of entries) {
    for (const [key, cell] of Object.entries(entry.cells ?? {})) {
      if (cell == null) continue
      if (!keys.includes(key)) keys.push(key)
    }
  }
  return keys.map((key) => ({ key }))
}

/**
 * A cell: plain text, or text with a muted `label` inline before it and/or a
 * muted `sub` line beneath. Those two options are what the verification log's
 * hand-written cells needed — `email: a@b.test` on one line, a recipient's role
 * and region under their name — so one shape replaced both components.
 */
function CellView({ cell }: { cell: LogCell | undefined }) {
  if (cell == null || cell === '') return <span style={mutedStyle}>—</span>
  if (typeof cell === 'string') return <span>{cell}</span>
  if (typeof cell !== 'object' || typeof cell.text !== 'string') {
    // A malformed entry shouldn't blank the row — show what's there.
    return <span style={mutedStyle}>{String(cell)}</span>
  }
  return (
    <div style={stackStyle}>
      <span>
        {cell.label ? <span style={mutedStyle}>{cell.label}: </span> : null}
        {cell.text}
      </span>
      {cell.sub ? <span style={subStyle}>{cell.sub}</span> : null}
    </div>
  )
}

/** The keyboard entry point; the focus ring is the browser's own. */
const focusableStyle: React.CSSProperties = { display: 'inline-block' }
/**
 * The drawer scrolls itself, so this must not: nesting a scrolling `<pre>`
 * inside a scrolling container gave two scrollbars on one panel, and a wheel
 * gesture that moved whichever the pointer happened to be over.
 */
const jsonStyle: React.CSSProperties = {
  margin: 0,
  fontSize: '12px',
  lineHeight: 1.6,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
  color: 'var(--theme-elevation-800)',
}
const mutedStyle: React.CSSProperties = { color: 'var(--theme-elevation-500)' }
const subStyle: React.CSSProperties = { ...mutedStyle, fontSize: '12px' }
const stackStyle: React.CSSProperties = { display: 'flex', flexDirection: 'column' }
const emptyStyle: React.CSSProperties = {
  color: 'var(--theme-elevation-500)',
  fontStyle: 'italic',
  fontSize: '13px',
}

export default LogTable
