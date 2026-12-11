'use client'

import type { ArrayFieldClientComponent, ClientField } from 'payload'

import {
  FieldDescription,
  FieldError,
  FieldLabel,
  RenderFields,
  useField,
  useForm,
  useFormFields,
} from '@payloadcms/ui'
import ISO6391 from 'iso-639-1'
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from 'react'

import { fieldId } from '@/components/admin/helpers/fieldId'
import { mergeFieldStyles } from '@/components/admin/helpers/mergeFieldStyles'
import { ToggleGroup } from '@/components/admin/ToggleGroupField'

import styles from './TranslatableField.module.css'

const SEPARATOR = '\u0000'

/**
 * The language being edited, shared by every `TranslatableField` on the page:
 * switching the title to French switches the description with it.
 */
let editing: string | null = null
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function useEditingLanguage(): [string | null, (language: string) => void] {
  const language = useSyncExternalStore(
    subscribe,
    () => editing,
    () => null,
  )
  const setLanguage = useCallback((next: string) => {
    if (next === editing) return
    editing = next
    for (const listener of listeners) listener()
  }, [])
  return [language, setLanguage]
}

/**
 * One translatable field, edited a language at a time (`translatableFieldsPlugin`).
 *
 * Stored as rows of `{ language, value }`; this shows the label, a toggle per
 * language the document lists, and the one row in the language chosen. The
 * choice is shared by every such field on the page (`useEditingLanguage`).
 *
 * A language listed without a row — one just added to the document — gets an
 * empty row here; a save drops it again if it stays empty. A row whose language
 * is no longer listed stays in the form, unshown, so listing it again restores
 * its text.
 */
const TranslatableField: ArrayFieldClientComponent = ({
  field,
  path: pathFromProps,
  parentSchemaPath,
  permissions,
  readOnly,
}) => {
  const { fields, label, name, admin } = field
  const languagesPath = (admin?.custom as { languagesPath?: string } | undefined)?.languagesPath
  const schemaPath = parentSchemaPath ? `${parentSchemaPath}.${name}` : name

  const { addFieldRow } = useForm()
  const { rows = [], path, showError } = useField<number>({ hasRows: true, path: pathFromProps })

  // Joined into one string, so an unrelated keystroke does not re-render this.
  const offeredKey = useFormFields(([formFields]) => {
    const value = languagesPath ? formFields[languagesPath]?.value : undefined
    return Array.isArray(value) ? value.join(SEPARATOR) : ''
  })
  const rowLanguagesKey = useFormFields(([formFields]) =>
    rows
      .map((_, index) => String(formFields[`${path}.${index}.language`]?.value ?? ''))
      .join(SEPARATOR),
  )
  // Which rows hold text, as one string for the same reason.
  const filledKey = useFormFields(([formFields]) =>
    rows
      .map((_, index) => (hasText(formFields[`${path}.${index}.value`]?.value) ? '1' : '0'))
      .join(''),
  )
  const offered = useMemo(() => (offeredKey ? offeredKey.split(SEPARATOR) : []), [offeredKey])
  const rowLanguages = useMemo(
    () => (rows.length ? rowLanguagesKey.split(SEPARATOR) : []),
    [rowLanguagesKey, rows.length],
  )

  const [chosen, setChosen] = useEditingLanguage()
  const language = chosen && offered.includes(chosen) ? chosen : offered[0]
  const rowIndex = language ? rowLanguages.indexOf(language) : -1
  const filled = (code: string) => filledKey[rowLanguages.indexOf(code)] === '1'
  // A language is missing this field's text where another language has some.
  const anyFilled = offered.some(filled)

  // One row per listed language, added once each.
  const requested = useRef(new Set<string>())
  useEffect(() => {
    if (readOnly) return
    const missing = offered.find(
      (code) => !rowLanguages.includes(code) && !requested.current.has(`${path}:${code}`),
    )
    if (!missing) return
    requested.current.add(`${path}:${missing}`)
    addFieldRow({
      path,
      rowIndex: rowLanguages.length,
      schemaPath,
      subFieldState: {
        language: { initialValue: missing, value: missing, valid: true },
        value: { initialValue: null, value: null, valid: true },
      },
    })
  }, [addFieldRow, offered, path, readOnly, rowLanguages, schemaPath])

  const valueFields = useMemo(
    () => fields.filter((sub: ClientField) => 'name' in sub && sub.name === 'value'),
    [fields],
  )

  return (
    <div className="field-type array" id={fieldId(path)} style={mergeFieldStyles(admin)}>
      <div className={styles.labelRow}>
        <FieldLabel label={label} />
        {offered.length > 1 && language && (
          <ToggleGroup
            aria-label="Language"
            options={offered.map((code) => ({
              label: code.toUpperCase(),
              title: ISO6391.getName(code) || code,
              value: code,
              alert: anyFilled && !filled(code) ? 'not translated' : undefined,
            }))}
            size="small"
            value={language}
            onChange={setChosen}
          />
        )}
      </div>
      <FieldError path={path} showError={showError} />
      {rowIndex >= 0 ? (
        // Every listed language's input stays mounted and only the chosen one
        // shows: remounting a rich-text editor on each switch flickers.
        // `forceRender`, because `RenderFields` otherwise defers a field until
        // it scrolls into view, and a hidden row never does until first shown.
        offered.map((code) => {
          const index = rowLanguages.indexOf(code)
          if (index < 0) return null
          return (
            <div key={`${path}.${index}`} hidden={code !== language} lang={code}>
              <RenderFields
                fields={valueFields}
                forceRender
                parentIndexPath=""
                parentPath={`${path}.${index}`}
                parentSchemaPath={schemaPath}
                permissions={permissions === true ? permissions : (permissions?.fields ?? true)}
                readOnly={readOnly}
              />
            </div>
          )
        })
      ) : (
        <p style={{ color: 'var(--theme-elevation-500)' }}>
          {offered.length ? '' : 'Choose the languages this class is held in first.'}
        </p>
      )}
      <FieldDescription description={admin?.description} path={path} />
    </div>
  )
}

/** Whether a row's value holds any text: a string, or a rich-text tree with a text node. */
function hasText(value: unknown): boolean {
  if (typeof value === 'string') return value.trim() !== ''
  if (!value || typeof value !== 'object') return false
  const node = value as { text?: unknown; root?: unknown; children?: unknown }
  if (typeof node.text === 'string' && node.text.trim() !== '') return true
  if (node.root) return hasText(node.root)
  return Array.isArray(node.children) && node.children.some(hasText)
}

export default TranslatableField
