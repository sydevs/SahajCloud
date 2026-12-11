import type { TranslatableCustom } from './declare'
import type {
  ArrayField,
  CollectionAfterReadHook,
  CollectionBeforeOperationHook,
  CollectionConfig,
  Field,
  FieldHook,
  Plugin,
  SelectType,
} from 'payload'

import { APIError } from 'payload'
import { toWords } from 'payload/shared'
import { z } from 'zod'

import { jsonField } from '@/fields/jsonField'
import { baseLanguageOrDefault } from '@/lib/locales'
import { lexicalToPlainText } from '@/lib/richEditor/lexicalToPlainText'
import { isRecord } from '@/lib/utilities/isRecord'
import { localeIsolatedReq } from '@/lib/utilities/localeIsolatedReq'

import {
  isOfferedIn,
  pickTranslation,
  type TranslationRow,
  upsertTranslation,
  writeLanguage,
} from './resolve'

/** The admin component that edits one translatable field, a language at a time. */
const TRANSLATABLE_FIELD = '@/components/admin/TranslatableField'

/** One translatable field, as the plugin found it. */
interface Translatable {
  /** The resolved field's data path: `title`, `address.room`. */
  path: string
  /** The rows' data path: `titleTranslations`, `address.roomTranslations`. */
  rowsPath: string
  options: TranslatableCustom['translatable']
  isEmpty: (value: unknown) => boolean
}

export interface TranslatableFieldsOptions {
  /** The `select` (`hasMany`, ISO 639-1) holding the languages a document is offered in. */
  languagesField: string
  /** The virtual field summarizing what a read answered with. */
  summaryField: string
}

/**
 * Turn every field declared `translatable()` into rows of `{ language, value }`,
 * one per language its document is offered in, and a computed field of the old
 * name answering the request locale's (`pickTranslation`).
 *
 * The rows are the only storage, so the document's languages can be reordered
 * or changed without moving any text. Everything a reader sees is computed:
 *
 * - **Reads** get the computed field. API clients never get the rows, so a
 *   read carries one language however many a document holds.
 * - **A plain write** of the old name (a CSV import, a proposal, an API
 *   client) lands as the row for the request's language where the document is
 *   offered in it, else for its first (`writeLanguage`).
 * - **The admin** edits the rows a language at a time (`TranslatableField`).
 *   A manager's read is padded with an empty row per listed language, so the
 *   form opens with every row it shows; a save drops the empty ones.
 *
 * ⚠ **Runs at config build over the collections as written**, like
 * `virtualFieldsPlugin`. A field inside an array or a block is not supported.
 */
export const translatableFieldsPlugin: Plugin = (config) => ({
  ...config,
  collections: config.collections?.map((collection) => withTranslations(collection, OPTIONS)),
})

/** Where a translating collection's config keeps what the plugin found. */
const CUSTOM_KEY = 'translatableFields'

/**
 * `data` with every plain value of a translatable field landed as its row, as
 * a create would store it — for a caller running Payload's field pass itself
 * (the class import's `fieldErrors`), which no operation hook reaches.
 */
export function plainValuesAsRows(
  collection: Pick<CollectionConfig, 'custom'>,
  data: Record<string, unknown>,
  locale: string | undefined,
): Record<string, unknown> {
  const found = (collection.custom?.[CUSTOM_KEY] ?? []) as Translatable[]
  const plain = plainEntries(found, data)
  if (plain.length === 0) return data
  const language = writeLanguage(
    data[OPTIONS.languagesField] as string[] | undefined,
    baseLanguageOrDefault(locale),
  )
  return landPlainValues(data, plain, {}, () => language)
}

/**
 * The write context under which a plain value lands on the row a read in the
 * request's locale answers from, rather than the request's own language: a
 * correction is to the text its sender saw, which may be the original (#1389).
 */
export const LAND_WHERE_READ = 'translatableLandWhereRead'

const plainEntries = (found: Translatable[], data: Record<string, unknown>) =>
  found.filter(
    (entry) =>
      getPath(data, entry.path) !== undefined && getPath(data, entry.rowsPath) === undefined,
  )

/** A copy of `data` with each plain value moved onto its rows, as `languageFor`'s. */
function landPlainValues(
  data: Record<string, unknown>,
  plain: Translatable[],
  stored: Record<string, unknown>,
  languageFor: (entry: Translatable, rows: TranslationRow[] | undefined) => string,
): Record<string, unknown> {
  const next = structuredClone(data)
  for (const entry of plain) {
    const value = getPath(next, entry.path)
    const rows = getPath(stored, entry.rowsPath) as TranslationRow[] | undefined
    setPath(next, entry.rowsPath, upsertTranslation(rows, languageFor(entry, rows), value ?? null))
    deletePath(next, entry.path)
  }
  return next
}

/** One spelling for every collection: Events is the only one translating today. */
const OPTIONS: TranslatableFieldsOptions = {
  languagesField: 'languages',
  summaryField: 'translation',
}

function withTranslations(
  collection: CollectionConfig,
  options: TranslatableFieldsOptions,
): CollectionConfig {
  const found: Translatable[] = []
  const fields = transformFields(collection.fields, '', found, options)
  if (found.length === 0) return collection

  return {
    ...collection,
    custom: { ...collection.custom, [CUSTOM_KEY]: found },
    fields: [...fields, summaryField(found, options)],
    hooks: {
      ...collection.hooks,
      beforeOperation: [
        writePlainValues(collection.slug, found, options),
        repairSelect(found, options),
        ...(collection.hooks?.beforeOperation ?? []),
      ],
      afterRead: [...(collection.hooks?.afterRead ?? []), withholdRows(found)],
    },
  }
}

/** The fields at one data level, each translatable one replaced by its rows and its reader. */
function transformFields(
  fields: Field[],
  prefix: string,
  found: Translatable[],
  options: TranslatableFieldsOptions,
): Field[] {
  return fields.flatMap((field): Field[] => {
    if (field.type === 'tabs') {
      return [
        {
          ...field,
          tabs: field.tabs.map((tab) =>
            'name' in tab && tab.name
              ? {
                  ...tab,
                  fields: transformFields(tab.fields, `${prefix}${tab.name}.`, found, options),
                }
              : { ...tab, fields: transformFields(tab.fields, prefix, found, options) },
          ),
        },
      ]
    }
    if (field.type === 'row' || field.type === 'collapsible') {
      return [{ ...field, fields: transformFields(field.fields, prefix, found, options) }]
    }
    if (field.type === 'group') {
      const nested = 'name' in field && field.name ? `${prefix}${field.name}.` : prefix
      return [{ ...field, fields: transformFields(field.fields, nested, found, options) }]
    }

    const declared = isRecord(field.custom) ? field.custom.translatable : undefined
    if (!('name' in field) || !isRecord(declared)) return [field]
    if (field.type !== 'text' && field.type !== 'richText' && field.type !== 'textarea') {
      throw new Error(`translatable(): ${prefix}${field.name} is a ${field.type} field`)
    }

    const translatableOptions = declared as TranslatableCustom['translatable']
    const { translatable: _declared, ...custom } = field.custom as Record<string, unknown>
    const entry: Translatable = {
      path: `${prefix}${field.name}`,
      rowsPath: `${prefix}${field.name}Translations`,
      options: translatableOptions,
      isEmpty: field.type === 'richText' ? isEmptyRichText : isEmptyText,
    }
    found.push(entry)

    const { name, label, required: _required, hooks: _hooks, admin = {}, ...valueField } = field
    const rows: ArrayField = {
      name: `${name}Translations`,
      type: 'array',
      label: label ?? toWords(name),
      admin: {
        condition: admin.condition,
        description: admin.description,
        components: { Field: TRANSLATABLE_FIELD },
        custom: { languagesPath: options.languagesField },
      },
      hooks: {
        afterRead: [padRows(entry, options)],
        beforeChange: [dropEmptyRows(entry)],
      },
      fields: [
        { name: 'language', type: 'text', required: true, admin: { hidden: true } },
        {
          ...valueField,
          name: 'value',
          label: false,
          custom,
          admin: { placeholder: 'placeholder' in admin ? admin.placeholder : undefined },
        } as Field,
      ],
    }

    // A computed field is never written, so it validates nothing.
    const { validate: _validate, ...readerField } = valueField as typeof valueField & {
      validate?: unknown
    }
    const reader = {
      ...readerField,
      name,
      label,
      custom,
      virtual: true,
      // Not read-only, which Payload makes a virtual field by default: a plain
      // write of this name is a real write (`writePlainValues`), and the
      // proposal intake reads read-only as system-written.
      admin: { disabled: true, readOnly: false },
      hooks: { afterRead: [readTranslation(entry, options)] },
    } as Field

    return [rows, reader]
  })
}

const isEmptyText = (value: unknown) => typeof value !== 'string' || value.trim() === ''

const isEmptyRichText = (value: unknown) =>
  !isRecord(value) || lexicalToPlainText(value).trim() === ''

/** The value at a dotted path, or undefined. */
function getPath(data: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((at, key) => (isRecord(at) ? at[key] : undefined), data)
}

/** What a reader in the request's language sees, by `pickTranslation`. */
function readTranslation(entry: Translatable, options: TranslatableFieldsOptions): FieldHook {
  return async ({ data, req, findMany }) => {
    const doc = (data ?? {}) as Record<string, unknown>
    const language = baseLanguageOrDefault(req.locale)
    const picked = pickTranslation({
      rows: getPath(doc, entry.rowsPath) as TranslationRow[] | undefined,
      offered: doc[options.languagesField] as string[] | undefined,
      language,
      isEmpty: entry.isEmpty,
      onlyWhenOffered: entry.options.onlyWhenOffered,
    })
    if (picked) return picked.value
    return (await entry.options.fallback?.({ data: doc, language, req, findMany })) ?? null
  }
}

/** A manager's read gets an empty row for every listed language without one. */
function padRows(entry: Translatable, options: TranslatableFieldsOptions): FieldHook {
  return ({ value, data, req, findMany }) => {
    if (findMany || req.user?.collection !== 'managers') return value
    const rows = Array.isArray(value) ? (value as TranslationRow[]) : []
    const languages = ((data ?? {}) as Record<string, unknown>)[options.languagesField]
    if (!Array.isArray(languages)) return value
    const missing = languages.filter(
      (language) => typeof language === 'string' && !rows.some((row) => row.language === language),
    )
    if (missing.length === 0) return value
    return [...rows, ...missing.map((language) => ({ id: rowId(), language, value: null }))]
  }
}

/** A Payload array row id: 24 hex characters, the shape its own rows carry. */
function rowId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
}

function dropEmptyRows(entry: Translatable): FieldHook {
  return ({ value }) =>
    Array.isArray(value)
      ? (value as TranslationRow[]).filter((row) => row.language && !entry.isEmpty(row.value))
      : value
}

/**
 * Land a plain write of a translatable field's old name as its row
 * (`writeLanguage`), before Payload reads the data. A write carrying the rows
 * themselves — the admin form — is left alone.
 */
function writePlainValues(
  slug: string,
  found: Translatable[],
  options: TranslatableFieldsOptions,
): CollectionBeforeOperationHook {
  return async ({ operation, args, req }) => {
    if (operation !== 'create' && operation !== 'update') return args
    const data = args.data as Record<string, unknown> | undefined
    if (!isRecord(data)) return args

    const plain = plainEntries(found, data)
    if (plain.length === 0) return args

    let stored: Record<string, unknown> = {}
    if (operation === 'update') {
      const id = (args as { id?: number | string }).id
      if (id === undefined) {
        throw new APIError(
          `Write ${plain.map((entry) => entry.rowsPath).join(', ')} on a bulk update: a plain value names no document's languages.`,
          400,
        )
      }
      const select: Record<string, unknown> = { [options.languagesField]: true }
      for (const entry of plain) setPath(select, entry.rowsPath, true)
      stored = ((await req.payload.findByID({
        collection: slug as never,
        id,
        depth: 0,
        draft: true,
        // A trashed row is written to restore it; a missing one is the
        // update's own Not Found to report.
        trash: true,
        disableErrors: true,
        overrideAccess: true,
        select: select as never,
        // No user, so `withholdRows` hands back every row: an API client's
        // write still keeps the languages it did not name.
        req: { ...localeIsolatedReq(req), user: null } as typeof req,
      })) ?? {}) as unknown as Record<string, unknown>
    }

    const offered = (data[options.languagesField] ?? stored[options.languagesField]) as
      string[] | undefined
    const requested = baseLanguageOrDefault(req.locale)
    const language = writeLanguage(offered, requested)
    const whereRead = req.context?.[LAND_WHERE_READ] === true
    args.data = landPlainValues(data, plain, stored, (entry, rows) =>
      whereRead
        ? (pickTranslation({ rows, offered, language: requested, isEmpty: entry.isEmpty })
            ?.language ?? language)
        : language,
    )
    return args
  }
}

function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const keys = path.split('.')
  const last = keys.pop() as string
  let at = target
  for (const key of keys) {
    if (!isRecord(at[key])) at[key] = {}
    at = at[key] as Record<string, unknown>
  }
  at[last] = value
}

function deletePath(target: Record<string, unknown>, path: string): void {
  const keys = path.split('.')
  const last = keys.pop() as string
  const parent = getPath(target, keys.join('.'))
  if (keys.length === 0) delete target[last]
  else if (isRecord(parent)) delete parent[last]
}

/**
 * Hand a computed field the rows and the languages it reads, when an
 * include-mode `select` names it alone — what `virtualFieldsPlugin` does for a
 * top-level field, at any depth.
 */
function repairSelect(
  found: Translatable[],
  options: TranslatableFieldsOptions,
): CollectionBeforeOperationHook {
  const inputs = new Map<string, string[]>(
    found.map((entry) => [
      entry.path,
      [entry.rowsPath, options.languagesField, ...(entry.options.fallbackInputs ?? [])],
    ]),
  )
  inputs.set(options.summaryField, [
    options.languagesField,
    ...found.map((entry) => entry.rowsPath),
  ])

  return ({ operation, args }) => {
    if (operation !== 'read') return args
    const select: unknown = args.select
    if (!isRecord(select) || Object.values(select).some((value) => value === false)) return args

    let patched: Record<string, unknown> | undefined
    for (const [path, needs] of inputs) {
      if (!getPath(patched ?? select, path)) continue
      patched ??= structuredClone(select)
      for (const input of needs) {
        const current = getPath(patched, input)
        if (current === true || isRecord(current)) continue
        setPath(patched, input, true)
      }
    }
    if (patched) args.select = patched as SelectType
    return args
  }
}

/** API clients get the computed fields, never the rows. */
function withholdRows(found: Translatable[]): CollectionAfterReadHook {
  return ({ doc, req }) => {
    if (!req.user || req.user.collection === 'managers') return doc
    for (const entry of found) deletePath(doc as Record<string, unknown>, entry.rowsPath)
    return doc
  }
}

/** Which language each translatable field answered in, and whether the document is offered in the read's. */
function summaryField(found: Translatable[], options: TranslatableFieldsOptions): Field {
  return jsonField({
    name: options.summaryField,
    schemaTitle: 'TranslationSummary',
    schema: z.strictObject({
      offered: z.boolean().describe('Whether the document is offered in the language read.'),
      languages: z
        .record(z.string(), z.string().nullable())
        .describe(
          'Each translatable field’s path, and the ISO 639-1 language its value is in: null when it has none.',
        ),
    }),
    virtual: true,
    admin: { disabled: true },
    hooks: {
      afterRead: [
        ({ data, req }) => {
          const doc = (data ?? {}) as Record<string, unknown>
          const language = baseLanguageOrDefault(req.locale)
          const offered = (doc[options.languagesField] ?? []) as string[]
          const languages: Record<string, string | null> = {}
          for (const entry of found) {
            const picked = pickTranslation({
              rows: getPath(doc, entry.rowsPath) as TranslationRow[] | undefined,
              offered,
              language,
              isEmpty: entry.isEmpty,
              onlyWhenOffered: entry.options.onlyWhenOffered,
            })
            languages[entry.path] = picked?.language ?? (entry.options.fallback ? language : null)
          }
          return { offered: isOfferedIn(offered, language), languages }
        },
      ],
    },
  })
}
