'use client'

import type { RelationshipFieldClientComponent, ValueWithRelation } from 'payload'

import { Button, RelationshipInput, TextInput, useField, withCondition } from '@payloadcms/ui'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { mergeFieldStyles } from '../helpers/mergeFieldStyles'
import { InfoBanner } from '../InfoBanner'
import { inviteEmailOf, withInviteOption } from './inviteOption'
import { requestInvite } from './inviteRequest'
import styles from './ManagerPicker.module.css'

const RELATION = 'managers'

type Invite =
  | { step: 'checking' | 'saving'; email: string; name: string }
  | { step: 'name'; email: string; name: string }
  | { step: 'refused'; email: string; message: string }
  | { step: 'added'; email: string }

type ManagerId = number | string

/**
 * `Regions.managers` and `Events.manager`: Payload's own relationship picker,
 * plus an "Invite …" option while the search box holds an email address.
 * Choosing it finds that person's account, or asks for their name and opens
 * one, then puts them in the field. The Save is still what assigns them, and
 * what queues their invitation.
 *
 * ⚠ **Payload's input exposes neither its search text nor its menu**, so the
 * text is read off the `input` events bubbling out of it, and the option is
 * added through `formatDisplayedOptions` — the one hook it offers. Picking it
 * never reaches the form: `onChange` intercepts the option before `setValue`.
 */
const ManagerPickerFieldComponent: RelationshipFieldClientComponent = (props) => {
  const {
    field,
    field: {
      admin: { allowCreate = true, allowEdit = true, description, isSortable = true } = {},
      hasMany = false,
      label,
      localized,
      required,
    },
    path: pathFromProps,
    readOnly,
    validate,
  } = props

  const memoizedValidate = useCallback(
    (value: unknown, options: Parameters<NonNullable<typeof validate>>[1]) =>
      typeof validate === 'function' ? validate(value as never, { ...options, required }) : true,
    [validate, required],
  )
  const {
    customComponents: { AfterInput, BeforeInput, Description, Error, Label } = {},
    disabled,
    filterOptions,
    initialValue,
    path,
    setValue,
    showError,
    value,
  } = useField<ManagerId | ManagerId[] | null>({
    potentiallyStalePath: pathFromProps,
    validate: memoizedValidate as never,
  })

  const [search, setSearch] = useState('')
  const [invite, setInvite] = useState<Invite | null>(null)
  // ⚠ **Bumped on every invite, to remount Payload's input.** It records the
  // option picked before `onChange` runs, and clears every other option when
  // the menu closes, so the intercepted pick dropped the label of the manager
  // a single-value field already held.
  const [generation, setGeneration] = useState(0)

  const ids = useMemo<ManagerId[]>(
    () => (Array.isArray(value) ? value : value == null ? [] : [value]),
    [value],
  )

  const add = useCallback(
    (id: ManagerId) => {
      if (hasMany) {
        if (!ids.some((existing) => String(existing) === String(id))) setValue([...ids, id])
      } else {
        setValue(id)
      }
    },
    [hasMany, ids, setValue],
  )

  const settle = useCallback(
    async (email: string, name?: string) => {
      const outcome = await requestInvite(email, name)
      if (outcome.status === 'refused') {
        setInvite({ step: 'refused', email, message: outcome.message })
      } else if (outcome.status === 'needs-name') {
        setInvite({ step: 'name', email, name: '' })
      } else {
        add(outcome.id)
        setInvite({ step: 'added', email })
      }
    },
    [add],
  )

  const start = useCallback(
    (email: string) => {
      setSearch('')
      setGeneration((current) => current + 1)
      setInvite({ step: 'checking', email, name: '' })
      void settle(email)
    },
    [settle],
  )

  const submitName = useCallback(() => {
    if (invite?.step !== 'name' || !invite.name.trim()) return
    setInvite({ ...invite, step: 'saving' })
    void settle(invite.email, invite.name.trim())
  }, [invite, settle])

  const toRelation = (id: ManagerId): ValueWithRelation => ({ relationTo: RELATION, value: id })

  const handleChange = (selected: null | ValueWithRelation | ValueWithRelation[]) => {
    const chosen = Array.isArray(selected) ? selected : selected ? [selected] : []
    const email = chosen.map((option) => inviteEmailOf(option.value)).find(Boolean)
    if (email) return start(email)
    setInvite(null)
    if (!hasMany) {
      setValue(chosen[0]?.value ?? null, chosen[0]?.value === value)
      return
    }
    const next = chosen.map((option) => option.value)
    const same = next.length === ids.length && next.every((id, i) => id === ids[i])
    setValue(next, same)
  }

  const isReadOnly = Boolean(readOnly || disabled)
  const invitePanel = isReadOnly ? null : (
    <InvitePanel
      invite={invite}
      onCancel={() => setInvite(null)}
      onName={(name) => invite?.step === 'name' && setInvite({ ...invite, name })}
      onSubmit={submitName}
      path={path}
    />
  )

  const shared = {
    AfterInput: (
      <>
        {invitePanel}
        {AfterInput}
      </>
    ),
    allowCreate,
    allowEdit,
    appearance: 'select' as const,
    BeforeInput,
    Description,
    description,
    Error,
    filterOptions,
    formatDisplayedOptions: (groups: Parameters<typeof withInviteOption>[0]) =>
      isReadOnly
        ? groups.flatMap((group) => group.options)
        : withInviteOption(groups, search, RELATION),
    isSortable,
    Label,
    label,
    localized,
    maxResultsPerRequest: 10,
    path,
    readOnly: isReadOnly,
    relationTo: [RELATION],
    required,
    showError,
    style: mergeFieldStyles(field.admin),
  }

  return (
    // `display: contents`, so the wrapper adds no box between the field and
    // its row; it is here only to hear the search box's `input` events. It is
    // no control of its own: the react-select input inside it is.
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions
    <div
      className={styles.listener}
      onBlur={() => setSearch('')}
      onInput={(event) => {
        // The name box inside the invite panel bubbles here too.
        const target = event.target as HTMLInputElement
        if (target.closest('.rs__control')) setSearch(target.value ?? '')
      }}
    >
      {hasMany ? (
        <RelationshipInput
          {...shared}
          hasMany
          key={generation}
          initialValue={toArray(initialValue).map(toRelation)}
          onChange={handleChange}
          value={ids.map(toRelation)}
        />
      ) : (
        <RelationshipInput
          {...shared}
          hasMany={false}
          key={generation}
          initialValue={initialValue == null ? null : toRelation(initialValue as ManagerId)}
          onChange={handleChange}
          value={ids[0] === undefined ? null : toRelation(ids[0])}
        />
      )}
    </div>
  )
}

function toArray(value: unknown): ManagerId[] {
  return Array.isArray(value) ? value : value == null ? [] : [value as ManagerId]
}

/** The steps an invite goes through, under the picker. */
function InvitePanel({
  invite,
  onCancel,
  onName,
  onSubmit,
  path,
}: {
  invite: Invite | null
  onCancel: () => void
  onName: (name: string) => void
  onSubmit: () => void
  path: string
}) {
  if (!invite) return null

  if (invite.step === 'checking') {
    return <InfoBanner inline>Looking up {invite.email}…</InfoBanner>
  }
  if (invite.step === 'refused') {
    return (
      <InfoBanner type="error" action={{ label: 'Dismiss', onClick: onCancel }}>
        {invite.message}
      </InfoBanner>
    )
  }
  if (invite.step === 'added') {
    return (
      <InfoBanner type="success" inline action={{ label: 'OK', onClick: onCancel }}>
        Added {invite.email}. They will be told once you save.
      </InfoBanner>
    )
  }

  const saving = invite.step === 'saving'
  return (
    <NamePrompt
      invite={invite}
      onCancel={onCancel}
      onName={onName}
      onSubmit={onSubmit}
      path={path}
      saving={saving}
    />
  )
}

function NamePrompt({
  invite,
  onCancel,
  onName,
  onSubmit,
  path,
  saving,
}: {
  invite: { email: string; name: string }
  onCancel: () => void
  onName: (name: string) => void
  onSubmit: () => void
  path: string
  saving: boolean
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => inputRef.current?.focus(), [])
  return (
    <div className={styles.invite}>
      <p className={styles.hint}>
        Nobody uses <strong>{invite.email}</strong> yet. Add their name, and they will get an
        invitation once you save.
      </p>
      <TextInput
        inputRef={inputRef as React.RefObject<HTMLInputElement>}
        label="Their name"
        onChange={(event: React.ChangeEvent<HTMLInputElement>) => onName(event.target.value)}
        // Enter would otherwise submit the whole document.
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          onSubmit()
        }}
        path={`${path}-invite-name`}
        readOnly={saving}
        required
        value={invite.name}
      />
      <div className={styles.actions}>
        <Button
          buttonStyle="primary"
          disabled={saving || !invite.name.trim()}
          margin={false}
          onClick={onSubmit}
          size="small"
        >
          {saving ? 'Inviting…' : 'Invite'}
        </Button>
        <Button
          buttonStyle="secondary"
          disabled={saving}
          margin={false}
          onClick={onCancel}
          size="small"
        >
          Cancel
        </Button>
      </div>
    </div>
  )
}

export const ManagerPickerField = withCondition(ManagerPickerFieldComponent)
