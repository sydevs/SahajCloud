/**
 * Payload's own field validation, run on a built class before the plugin
 * creates it.
 *
 * ⚠ **Needed because the import creates drafts, and a draft save skips
 * validation** (`payload/dist/collections/operations/create.js`). Without this a
 * bad value surfaced only at the publish, long after the spreadsheet was put away.
 * The real pass enforces every Events rule the day it lands, in Payload's wording.
 */

import type { JsonObject, PayloadRequest, RequestContext, ValidationFieldError } from 'payload'

import { beforeChangeTraverseFields, getDefaultValue } from 'payload'

import { plainValuesAsRows } from '@/plugins/translatableFields'

import { IMPORT_COLUMNS } from './csv/columns'

/** The CSV column a field path is reported under, by its longest matching prefix. */
const COLUMN_OF = new Map(
  IMPORT_COLUMNS.flatMap(({ field, name }) => (field ? [[field, name]] : [])),
)

function columnOf(rawPath: string): string {
  // A translatable field is checked on its row: `titleTranslations.0.value`.
  const path = rawPath.replace(/([A-Za-z]+)Translations\.\d+\.value$/, '$1')
  if (path === 'schedule.firstDate') return 'date/startTime'
  for (let prefix = path; prefix; prefix = prefix.slice(0, Math.max(prefix.lastIndexOf('.'), 0))) {
    const column = COLUMN_OF.get(prefix)
    if (column) return column
  }
  return path
}

/**
 * Why Payload would refuse this class, one sentence per field, or none.
 *
 * ⚠ **`beforeChangeTraverseFields` is exported by `payload` but undocumented.**
 * `tests/int/event-imports.int.spec.ts` pins what this relies on: a refused value
 * comes back as a column-named reason. Field `beforeChange` hooks run as part of
 * the pass, on a copy, so nothing they write reaches the class.
 */
export async function fieldErrors(
  req: PayloadRequest,
  data: JsonObject,
  /** The context the create will carry — the stage guard is one of these hooks. */
  context: RequestContext,
  /** Fields left to the real write, such as a region the run has yet to create. */
  { skipPaths = [] }: { skipPaths?: readonly string[] } = {},
): Promise<string[]> {
  const collection = req.payload.collections.events.config
  // Payload's field pass checks the stored shape, so a plain title lands as
  // its row first, as the create's own operation hook will land it.
  const copy = plainValuesAsRows(collection, structuredClone(data), req.locale) as JsonObject
  // ⚠ Payload fills a `defaultValue` in its beforeValidate pass, which this one skips.
  // Without this, a required field no spreadsheet column carries — `publicStatus`, stamped
  // on save — is reported missing on every row, and the whole import fails.
  for (const field of collection.flattenedFields) {
    if (copy[field.name] !== undefined) continue
    if (!('defaultValue' in field) || field.defaultValue === undefined) continue
    copy[field.name] = await getDefaultValue({
      defaultValue: field.defaultValue,
      locale: req.locale || '',
      req,
      user: req.user,
    })
  }
  const errors: ValidationFieldError[] = []
  await beforeChangeTraverseFields({
    collection,
    context,
    data: copy,
    doc: {},
    docWithLocales: {},
    errors,
    fieldLabelPath: '',
    fields: collection.fields,
    global: null,
    mergeLocaleActions: [],
    operation: 'create',
    overrideAccess: true,
    parentIndexPath: '',
    parentIsLocalized: false,
    parentPath: '',
    parentSchemaPath: '',
    req,
    siblingData: copy,
    siblingDoc: {},
    siblingDocWithLocales: {},
    skipValidation: false,
  })
  return reasonsOf(errors.filter(({ path }) => !skipPaths.includes(path)))
}

/** Payload's field errors, each under the CSV column that held the value. */
export function reasonsOf(
  errors: readonly Pick<ValidationFieldError, 'message' | 'path'>[],
): string[] {
  return errors.map(({ message, path }) => `${columnOf(path)}: ${message}`)
}
