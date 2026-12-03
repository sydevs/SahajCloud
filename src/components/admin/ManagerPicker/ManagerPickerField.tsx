'use client'

import type { RelationshipFieldClientComponent, ValueWithRelation } from 'payload'

import {
  Button,
  RelationshipInput,
  TextInput,
  useDocumentInfo,
  useField,
  withCondition,
} from '@payloadcms/ui'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { InviteByEmailResponse } from '@/collections/Managers/endpoints/inviteByEmail'

import { inviteEmailOf, isHintValue, withInviteOption } from './inviteOption'
import styles from './ManagerPicker.module.css'
import { type PendingManager, PendingManagersContext } from './pendingManagers'
import { fieldId } from '../helpers/fieldId'
import { mergeFieldStyles } from '../helpers/mergeFieldStyles'
import { postJson, refusalMessage } from '../helpers/payloadListFetcher'
import { InfoBanner } from '../InfoBanner'

const RELATION = 'managers'
/**
 * ⚠ One array for every render: Payload's input resets its options, and
 * refetches them with the menu open, whenever `relationTo` changes identity.
 */
const RELATION_TO = [RELATION]

type Invite =
  | { step: 'checking' | 'name' | 'saving' | 'added'; email: string }
  | { step: 'refused'; message: string }

type ManagerId = number | string

const toArray = <T,>(value: null | T | T[] | undefined): T[] =>
  Array.isArray(value) ? value : value == null ? [] : [value]

const toRelation = (id: ManagerId): ValueWithRelation => ({ relationTo: RELATION, value: id })

const FAILED = 'This person could not be invited. Please try again.'

/**
 * Ask the server to find, or with `name` create, the account an address
 * belongs to.
 *
 * No `locale`: the endpoint's gate resolves no per-locale role
 * (`docs/rules/access.md`, "What a check with no locale means").
 */
async function requestInvite(
  email: string,
  name?: string,
): Promise<InviteByEmailResponse | { status: 'refused'; message: string }> {
  const { body, ok } = await postJson('/api/managers/invite-by-email', { email, name })
  if (ok && body && typeof body === 'object' && 'status' in body) {
    return body as InviteByEmailResponse
  }
  return { status: 'refused', message: refusalMessage(body) ?? FAILED }
}

/**
 * `Regions.managers` and `Events.manager`: Payload's relationship picker, plus
 * an "Invite …" option while the search box holds an email address. It finds
 * that person's account, or asks for their name and opens one, then puts them
 * in the field for the Save to assign (`docs/rules/access.md`).
 *
 * ⚠ **Payload's input exposes neither its search text nor its menu**, so this
 * stands on seven of its internals: the search text read off bubbling
 * events, the input root's `field-<path>` id, react-select's
 * `rs__control` class, `formatDisplayedOptions`, a `filterOption` matching the
 * label, `onChange` before `setValue`, and `relationTo` keeping one identity.
 * Each fails silently, the option or a held manager's label just going
 * missing, so `tests/unit/manager-picker-payload-seams.spec.ts` pins all but
 * the first, which no source line carries.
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

  const ids = toArray(value)
  // Read after an awaited request, so a change made meanwhile is kept.
  const idsRef = useRef(ids)
  idsRef.current = ids

  const [search, setSearch] = useState('')
  const [invite, setInvite] = useState<Invite | null>(null)
  // ⚠ **Bumped on every invite, to remount Payload's input.** It records the
  // option picked before `onChange` runs, and clears every other option when
  // the menu closes, so the intercepted pick dropped the label of the manager
  // a single-value field already held.
  const [generation, setGeneration] = useState(0)
  /** The request whose answer still counts; Cancel and a new invite move it on. */
  const requestRef = useRef(0)
  const [pending, setPending] = useState<ReadonlyMap<string, PendingManager>>(new Map())
  const remember = (id: ManagerId, manager: PendingManager) =>
    setPending((known) => new Map(known).set(String(id), manager))
  /**
   * Every name the input has loaded, its chips' included, for the contacts
   * table. Collected while Payload draws the menu, where no state may be set,
   * and published after the render that found a new one.
   */
  const labelsRef = useRef(new Map<string, string>())
  const [labels, setLabels] = useState<ReadonlyMap<string, string>>(new Map())
  // No dependencies: a ref changing re-runs nothing. The size test ends it.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (labelsRef.current.size !== labels.size) setLabels(new Map(labelsRef.current))
  })
  const known = useMemo(() => {
    const merged = new Map<string, PendingManager>()
    for (const [id, name] of labels) merged.set(id, { name })
    for (const [id, manager] of pending) merged.set(id, manager)
    return merged
  }, [labels, pending])

  const run = (email: string, name?: string) => {
    const request = ++requestRef.current
    setInvite({ step: name ? 'saving' : 'checking', email })
    void requestInvite(email, name).then((outcome) => {
      if (request !== requestRef.current) return
      if (outcome.status === 'refused') {
        setInvite({ step: 'refused', message: outcome.message })
      } else if (outcome.status === 'needs-name') {
        setInvite({ step: 'name', email })
      } else {
        remember(
          outcome.id,
          outcome.status === 'created'
            ? { email, invited: true, name: name ?? email }
            : { email, name: outcome.name },
        )
        const current = idsRef.current
        if (!current.includes(outcome.id)) setValue(hasMany ? [...current, outcome.id] : outcome.id)
        setInvite({ step: 'added', email })
      }
    })
  }

  // A save answers the "added" and "refused" notices, so they go with it; a
  // name half typed stays. `savedDocumentData` is replaced by a save alone,
  // where `lastUpdateTime` also moves when the document lock changes hands.
  const { savedDocumentData } = useDocumentInfo()
  const savedRef = useRef(savedDocumentData)
  useEffect(() => {
    if (savedRef.current === savedDocumentData) return
    savedRef.current = savedDocumentData
    setInvite((current) =>
      current?.step === 'added' || current?.step === 'refused' ? null : current,
    )
  }, [savedDocumentData])

  const cancel = () => {
    requestRef.current++
    setInvite(null)
  }

  const handleChange = (selected: null | ValueWithRelation | ValueWithRelation[]) => {
    const chosen = toArray(selected).filter((option) => !isHintValue(option.value))
    setSearch('')
    const email = chosen.map((option) => inviteEmailOf(option.value)).find(Boolean)
    if (email) {
      setGeneration((current) => current + 1)
      return run(email)
    }
    setInvite(null)
    const next = chosen.map((option) => option.value)
    const same = next.length === ids.length && next.every((id, i) => id === ids[i])
    setValue(hasMany ? next : (next[0] ?? null), same)
  }

  // ⚠ **Listened for on `document`, and matched to the input's root by id.**
  // A wrapper element would take the field's bottom margin away: Payload
  // spaces fields with `.render-fields > .field-type`, `display: contents`
  // included. And a listener on the root itself runs before React's own, so
  // the re-render it starts resets react-select's input and drops the
  // character just typed.
  useEffect(() => {
    const inField = (event: Event) =>
      event.target instanceof HTMLInputElement &&
      // The invite panel's name box bubbles here too.
      event.target.closest('.rs__control')?.closest(`#${CSS.escape(fieldId(path))}`)
        ? event.target
        : null
    /** Follows the search box, including the clears that fire no `input` event. */
    const follow = (event: Event) => {
      const input = inField(event)
      if (input) setSearch(input.value)
    }
    const clear = (event: Event) => {
      if (inField(event)) setSearch('')
    }
    document.addEventListener('input', follow)
    document.addEventListener('keyup', follow)
    document.addEventListener('focusout', clear)
    return () => {
      document.removeEventListener('input', follow)
      document.removeEventListener('keyup', follow)
      document.removeEventListener('focusout', clear)
    }
  }, [path])

  const isReadOnly = Boolean(readOnly || disabled)
  const selected = ids.map(toRelation)
  const initial = toArray(initialValue).map(toRelation)

  return (
    <PendingManagersContext value={known}>
      <RelationshipInput
        AfterInput={
          <>
            {isReadOnly || !invite ? null : (
              <div className={styles.panel}>
                <InvitePanel invite={invite} onCancel={cancel} onSubmit={run} path={path} />
              </div>
            )}
            {AfterInput}
          </>
        }
        allowCreate={allowCreate}
        allowEdit={allowEdit}
        BeforeInput={BeforeInput}
        className={styles.picker}
        Description={Description}
        description={description}
        Error={Error}
        filterOptions={filterOptions}
        formatDisplayedOptions={(groups) => {
          for (const option of groups.flatMap((group) => group.options)) {
            labelsRef.current.set(String(option.value), option.label)
          }
          return withInviteOption(groups, search, RELATION)
        }}
        isSortable={isSortable}
        key={generation}
        Label={Label}
        label={label}
        localized={localized}
        onChange={handleChange}
        path={path}
        readOnly={isReadOnly}
        relationTo={RELATION_TO}
        required={required}
        showError={showError}
        style={mergeFieldStyles(field.admin)}
        {...(hasMany
          ? { hasMany: true, initialValue: initial, value: selected }
          : { hasMany: false, initialValue: initial[0] ?? null, value: selected[0] ?? null })}
      />
    </PendingManagersContext>
  )
}

/** The steps an invite goes through, under the picker. */
function InvitePanel({
  invite,
  onCancel,
  onSubmit,
  path,
}: {
  invite: Invite
  onCancel: () => void
  onSubmit: (email: string, name: string) => void
  path: string
}) {
  switch (invite.step) {
    case 'checking':
      return (
        <InfoBanner inline action={{ label: 'Cancel', onClick: onCancel }}>
          Looking up {invite.email}…
        </InfoBanner>
      )
    case 'refused':
      return (
        <InfoBanner type="error" action={{ label: 'Dismiss', onClick: onCancel }}>
          {invite.message}
        </InfoBanner>
      )
    case 'added':
      return (
        <InfoBanner type="success" inline action={{ label: 'Dismiss', onClick: onCancel }}>
          Added {invite.email}. They will be told once you save.
        </InfoBanner>
      )
    default:
      return (
        <NamePrompt
          email={invite.email}
          onCancel={onCancel}
          onSubmit={(name) => onSubmit(invite.email, name)}
          path={path}
          saving={invite.step === 'saving'}
        />
      )
  }
}

function NamePrompt({
  email,
  onCancel,
  onSubmit,
  path,
  saving,
}: {
  email: string
  onCancel: () => void
  onSubmit: (name: string) => void
  path: string
  saving: boolean
}) {
  const [name, setName] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => inputRef.current?.focus(), [])

  const submit = () => {
    if (!saving && name.trim()) onSubmit(name.trim())
  }

  return (
    <div className={styles.card}>
      <div>
        <div className={styles.title}>Invite {email}</div>
        <p className={styles.hint}>
          No account uses this address yet. Add their name, and they will get an invitation once you
          save.
        </p>
      </div>
      <TextInput
        inputRef={inputRef as React.RefObject<HTMLInputElement>}
        label="Their name"
        onChange={(event: React.ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
        // Enter would otherwise submit the whole document.
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return
          event.preventDefault()
          submit()
        }}
        path={`${path}-invite-name`}
        readOnly={saving}
        required
        value={name}
      />
      <div className={styles.actions}>
        <Button
          buttonStyle="primary"
          disabled={saving || !name.trim()}
          margin={false}
          onClick={submit}
          size="small"
        >
          {saving ? 'Inviting…' : 'Invite'}
        </Button>
        <Button buttonStyle="secondary" margin={false} onClick={onCancel} size="small">
          Cancel
        </Button>
      </div>
    </div>
  )
}

export const ManagerPickerField = withCondition(ManagerPickerFieldComponent)
