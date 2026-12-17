'use client'

import type { StepStatus } from '../model/installModel'
import type { Action, Notice, ReferenceTable, Step, TrackId } from '../steps/steps'

import { Button, Collapsible, FieldDescription } from '@payloadcms/ui'
import React, { useState } from 'react'

import { CopyBlock } from '@/components/admin/CopyBlock'
import { StackedTable } from '@/components/admin/helpers/stackedTable'
import InfoBanner from '@/components/admin/InfoBanner'
import { StatusIcon } from '@/components/admin/ReadinessField/StatusIcon'
import { ToggleGroup } from '@/components/admin/ToggleGroupField/ToggleGroup'
import type { EmbedHeight } from '@/lib/clients/site'

import styles from '../InstallGuide.module.css'

/** What each map height does, in the volunteer's terms. */
const EMBED_HEIGHT_LABELS: Record<EmbedHeight, { label: string; description: string }> = {
  fixed: {
    label: '640 pixels',
    description: 'A fixed box between your header and footer. Fits any page.',
  },
  screen: {
    label: '80% of screen',
    description: 'Grows with the screen, leaving room for your header.',
  },
  window: {
    label: 'Whole window',
    description: 'Covers the browser window, your header included, like an app.',
  },
}

/** The map height a step's `embed-height` choice reads and sets. */
interface HeightChoice {
  value: EmbedHeight
  onChange: (next: EmbedHeight) => void
}

/** A step's or a track's notice, with a button where it offers another track. */
export function NoticeBanner({
  notice,
  onSwitch,
}: {
  notice: Notice
  onSwitch?: (to: TrackId) => void
}) {
  const { action } = notice
  return (
    <InfoBanner
      action={
        action && onSwitch ? { label: action.label, onClick: () => onSwitch(action.to) } : undefined
      }
      title={notice.title}
      type={notice.tone ?? 'default'}
    >
      {notice.text}
    </InfoBanner>
  )
}

/** One card in a section: its title, its light, and whatever a check says folds or opens it. */
export function StepCard({
  id,
  title,
  status,
  unobservable,
  quiet = false,
  children,
}: {
  id: string
  title: string
  status?: StepStatus
  unobservable?: boolean
  /** A card nothing checks, in a section where saying so on each one is noise. */
  quiet?: boolean
  children: React.ReactNode
}): React.ReactElement {
  const foldKey = useFoldKey(status?.state)
  return (
    <li data-step={id}>
      <Collapsible
        key={foldKey}
        actions={quiet ? null : <StepState status={status} unobservable={unobservable} />}
        collapsibleStyle={status?.state === 'fail' ? 'error' : 'default'}
        header={<span className={styles.stepTitle}>{title}</span>}
        initCollapsed={status?.state === 'pass' || status?.state === 'done'}
      >
        {children}
      </Collapsible>
    </li>
  )
}

/** A step's instructions, and what the checks say is wrong with it. */
export function StepBody({
  step,
  status,
  height,
  onSwitch,
}: {
  step: Pick<Step, 'actions' | 'notice'>
  status?: StepStatus
  height?: HeightChoice
  onSwitch?: (to: TrackId) => void
}): React.ReactElement {
  const failed = status?.state === 'fail'
  return (
    <>
      {step.notice ? (
        <div className={styles.stepNotice}>
          <NoticeBanner notice={step.notice} onSwitch={onSwitch} />
        </div>
      ) : null}
      <ol className={styles.actions}>
        {/* By position: a step's actions are a fixed list, and the custom snippet's
            text changes with the height chosen inside it. */}
        {step.actions.map((action, index) => (
          <ActionItem action={action} height={height} key={index} />
        ))}
      </ol>

      {failed && status.messages.length > 0 ? (
        <ul className={styles.stepMessages}>
          {status.messages.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}
    </>
  )
}

/**
 * The key a step card remounts on, which is when `initCollapsed` is read again: a check that
 * confirms the step folds it, and one that fails it opens it. An edit that only returns it to
 * unchecked keeps the key, so changing an answer leaves every card as it was.
 */
function useFoldKey(state: StepStatus['state'] | undefined): string {
  const [key, setKey] = useState<string>(state ?? 'none')
  if (state && state !== 'unknown' && state !== key) setKey(state)
  return state && state !== 'unknown' ? state : key
}

/**
 * One instruction, with what it needs right under it: a value to copy, or a file
 * to download.
 */
function ActionItem({ action, height }: { action: Action; height?: HeightChoice }) {
  if (typeof action === 'string') {
    return (
      <li>
        <Inline text={action} />
      </li>
    )
  }
  const { text, snippet, download, choice, items, table } = action
  return (
    <li>
      <Inline text={text} />
      {items ? (
        <ul className={styles.subItems}>
          {items.map((item) => (
            <li key={item}>
              <Inline text={item} />
            </li>
          ))}
        </ul>
      ) : null}
      {table ? <ActionTable table={table} /> : null}
      {choice === 'embed-height' && height ? (
        <div className={styles.inlineChoice}>
          <ToggleGroup
            aria-label="Map height"
            onChange={(next) => height.onChange(next as EmbedHeight)}
            options={(Object.keys(EMBED_HEIGHT_LABELS) as EmbedHeight[]).map((id) => ({
              label: EMBED_HEIGHT_LABELS[id].label,
              value: id,
            }))}
            value={height.value}
          />
          <FieldDescription
            description={EMBED_HEIGHT_LABELS[height.value].description}
            path="embedHeight"
          />
        </div>
      ) : null}
      {download ? (
        <div className={styles.inlineValue}>
          <Button buttonStyle="primary" el="anchor" margin={false} size="small" url={download.url}>
            {download.label}
          </Button>
        </div>
      ) : null}
      {snippet ? <CopyBlock snippet={snippet} /> : null}
    </li>
  )
}

/** A small reference table: one row per thing to send or to connect. */
function ActionTable({ table }: { table: ReferenceTable }) {
  return (
    <div className={styles.actionTable}>
      <StackedTable
        appearance="condensed"
        columns={table.headings.map((heading, column) => ({
          accessor: `column-${column}`,
          cells: table.rows.map((row) => <Inline key={row[0]} text={row[column] ?? ''} />),
          heading,
        }))}
        rows={table.rows.map((row) => ({ id: row[0] }))}
      />
    </div>
  )
}

/**
 * Step text, with the two marks a step may carry: `**bold**` for a button the
 * volunteer has to find, and `` `code` `` for a name a developer types.
 */
export function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, index) =>
        part.startsWith('**') && part.endsWith('**') && part.length > 4 ? (
          <strong key={index}>{part.slice(2, -2)}</strong>
        ) : part.startsWith('`') && part.endsWith('`') && part.length > 2 ? (
          <code className={styles.inlineMark} key={index}>
            {part.slice(1, -1)}
          </code>
        ) : (
          part
        ),
      )}
    </>
  )
}

/** The step's check result, quiet unless there is one. */
function StepState({ status, unobservable }: { status?: StepStatus; unobservable?: boolean }) {
  if (status?.state === 'done') {
    return (
      <span className={styles.statePass} title="A later step is confirmed, so this one was done.">
        <StatusIcon passed title="Done" />
        Done
      </span>
    )
  }
  if (status && status.state !== 'unknown') {
    const passed = status.state === 'pass'
    return (
      <span className={passed ? styles.statePass : styles.stateFail}>
        <StatusIcon passed={passed} />
        {passed ? 'Confirmed' : 'Check this step'}
      </span>
    )
  }
  return unobservable ? <span className={styles.stateQuiet}>Not checked automatically</span> : null
}
