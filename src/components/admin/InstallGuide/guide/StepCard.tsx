'use client'

import type { StepStatus } from '../model/installModel'
import type { Action, ReferenceTable, Step, TrackId } from '../steps/trackMeta'

import { Button, Collapsible, FieldDescription } from '@payloadcms/ui'
import React, { useState } from 'react'

import { CopyBlock } from '@/components/admin/CopyBlock'
import { StackedTable } from '@/components/admin/helpers/stackedTable'
import { StatusIcon } from '@/components/admin/ReadinessField/StatusIcon'
import { ToggleGroup } from '@/components/admin/ToggleGroupField/ToggleGroup'
import type { AtlasTheme } from '@/lib/atlas/theme'
import type { EmbedHeight, EmbedOptions } from '@/lib/clients/site'

import styles from '../InstallGuide.module.css'
import { Inline, NoticeBanner } from './parts'

type ChoiceLabels<T extends string> = Record<T, { label: string; description: string }>

/** Every choice a step offers, in the volunteer's terms. */
const CHOICES: Record<keyof EmbedOptions, { ariaLabel: string; labels: ChoiceLabels<string> }> = {
  height: {
    ariaLabel: 'Map height',
    labels: {
      '640px': {
        label: '640 pixels',
        description: 'The same height on every screen, and the classes as a list with no map.',
      },
      '80vh': { label: '80% of screen', description: 'Leaves room for your header.' },
      '100vh': { label: 'Whole window', description: 'As tall as the browser window.' },
    } satisfies ChoiceLabels<EmbedHeight>,
  },
  theme: {
    // A frame cannot see the page around it, so every scheme here is a decision.
    ariaLabel: 'Map colours',
    labels: {
      auto: {
        label: 'Visitor’s device',
        description: 'Light or dark, as each visitor’s device is set.',
      },
      light: { label: 'Light', description: 'Always light, for a light page.' },
      dark: { label: 'Dark', description: 'Always dark, for a dark page.' },
    } satisfies ChoiceLabels<AtlasTheme>,
  },
}

/** The iframe snippet's choices, which a step's `choice` reads one of and sets. */
interface EmbedChoices {
  value: Required<EmbedOptions>
  onChange: (patch: EmbedOptions) => void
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
  embed,
  onSwitch,
}: {
  step: Pick<Step, 'actions' | 'notice'>
  status?: StepStatus
  embed?: EmbedChoices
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
        {/* By position: a step's actions are a fixed list, and a snippet's text
            changes with the choices above it. */}
        {step.actions.map((action, index) => (
          <ActionItem action={action} embed={embed} key={index} />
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
function ActionItem({ action, embed }: { action: Action; embed?: EmbedChoices }) {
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
      {choice && embed ? <ChoiceToggle embed={embed} id={choice} /> : null}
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

/** One choice above a snippet: its options, and what the chosen one does. */
function ChoiceToggle({ embed, id }: { embed: EmbedChoices; id: keyof EmbedOptions }) {
  const { ariaLabel, labels } = CHOICES[id]
  const value = embed.value[id]
  return (
    <div className={styles.inlineChoice}>
      <ToggleGroup
        aria-label={ariaLabel}
        onChange={(next) => embed.onChange({ [id]: next })}
        options={Object.entries(labels).map(([option, { label }]) => ({ label, value: option }))}
        value={value}
      />
      <FieldDescription description={labels[value].description} path={id} />
    </div>
  )
}
