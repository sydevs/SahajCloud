'use client'

import type { FieldClientComponent, JSONFieldClient } from 'payload'

import { FieldLabel, useField } from '@payloadcms/ui'
import React from 'react'

import type {
  DiffSegment,
  ProposedChange,
} from '@/collections/UserSubmissions/lifecycle/proposedChanges'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'

import './styles.css'

/**
 * Only a *changed* field is named as such. An addition shows a single green
 * line and a removal a single red one — saying so again beside the field name
 * is noise on the states that were never ambiguous.
 */
const CHANGED_SUFFIX = ' — Changed'

/** One row: `−` removed, `+` added, or an unchanged line kept for context. */
function DiffLine({
  kind,
  text,
  label,
}: {
  kind: DiffSegment['kind']
  text: string | null
  label?: string
}) {
  const marker = { removed: '−', added: '+', same: ' ' }[kind]
  return (
    <div className={`event-submission-changes__line event-submission-changes__line--${kind}`}>
      <span className="event-submission-changes__marker">{marker}</span>
      <span>
        {label !== undefined && <strong>{label}:</strong>}
        {label !== undefined && text ? ' ' : null}
        {text ?? 'empty'}
      </span>
    </div>
  )
}

/** A long value rendered once, with only the edited words highlighted. */
function WordDiff({ segments }: { segments: DiffSegment[] }) {
  return (
    <div className="event-submission-changes__line event-submission-changes__line--words">
      <span>
        {segments.map((segment, index) => (
          <span
            key={index}
            className={
              segment.kind === 'same'
                ? undefined
                : `event-submission-changes__word--${segment.kind}`
            }
          >
            {segment.text}
          </span>
        ))}
      </span>
    </div>
  )
}

/**
 * The reviewer's whole job: what this submission would change about the event. A **unified** diff
 * — the current value struck out in red above the proposed value in green — and not side-by-side
 * columns, because with live preview open this field gets about a third of the window, where a
 * current/proposed table wrapped every value onto three lines.
 */
const SubmissionChanges: FieldClientComponent = ({ field }) => {
  const { label } = field as JSONFieldClient
  // `proposedChanges` is computed server-side (`computeReviewFields.ts`): the browser has the
  // proposal but not the event it would land on. Keeping the diffing there leaves this component
  // free of logic and unit-testable without a DOM.
  const { value } = useField<ProposedChange[]>()
  const changes = Array.isArray(value) ? value : []

  return (
    <div className="field-type json read-only" style={mergeFieldStyles(field.admin)}>
      <FieldLabel label={label} />
      <div className="field-type__wrap">
        {changes.length === 0 ? (
          <div className="event-submission-changes__empty">
            This submission would not change anything on the event.
          </div>
        ) : (
          changes.map((change) => (
            <div className="event-submission-changes__entry" key={change.path}>
              <div className="event-submission-changes__label">
                {change.label}
                {change.kind === 'changed' && (
                  <span className="event-submission-changes__kind">{CHANGED_SUFFIX}</span>
                )}
              </div>
              {change.lines ? (
                // A group or schedule, line by line: each changed line whole, old above new.
                <div className="event-submission-changes__lines">
                  {change.lines.map((line, index) => (
                    <DiffLine key={index} {...line} />
                  ))}
                </div>
              ) : change.segments ? (
                <WordDiff segments={change.segments} />
              ) : (
                <>
                  {/* An addition has no "before" worth a struck-out `empty`
                      line, and a removal has no "after" — show only the side
                      that says something. */}
                  {change.kind !== 'added' && <DiffLine kind="removed" text={change.before} />}
                  {change.kind !== 'removed' && <DiffLine kind="added" text={change.after} />}
                </>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  )
}

export default SubmissionChanges
