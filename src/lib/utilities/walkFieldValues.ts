/**
 * One walk over a document against the fields that declare it, for the callers
 * that need the value beside its field rather than the schema alone.
 *
 * The descent is what is shared: array rows, blocks matched on their row's
 * `blockType`, and nested `flattenedFields` all read the same way whatever the
 * caller is looking for, and each caller differs only at the leaf it keeps.
 * Unnamed containers — rows, collapsibles, unnamed tabs — are already
 * flattened away by Payload, so a named field at any depth is visited exactly
 * once.
 */
import type { FlattenedField } from 'payload'

import { isRecord } from './isRecord'

/**
 * Called for every named field the walk reaches.
 *
 * `path` is the field's dotted path from the walk's root, with a block's own
 * fields under `<path>[<blockSlug>]` so two blocks in one list stay apart. A
 * caller that only needs the field and its value ignores it.
 */
export type FieldValueVisitor = (field: FlattenedField, value: unknown, path: string) => void

export function walkFieldValues(
  fields: readonly FlattenedField[],
  data: unknown,
  visit: FieldValueVisitor,
  prefix = '',
): void {
  if (!isRecord(data)) return
  for (const field of fields) {
    if (!('name' in field)) continue
    const path = prefix ? `${prefix}.${field.name}` : field.name
    const value = data[field.name]
    visit(field, value, path)

    if (field.type === 'array') {
      for (const row of Array.isArray(value) ? value : []) {
        walkFieldValues(field.flattenedFields, row, visit, path)
      }
    } else if (field.type === 'blocks') {
      // shortcut: a block named by slug from `config.blocks` carries no fields
      // here; resolve `blockReferences` once a caller's schema uses one.
      for (const row of Array.isArray(value) ? value : []) {
        const block = isRecord(row) ? field.blocks?.find((b) => b.slug === row.blockType) : null
        if (block) walkFieldValues(block.flattenedFields, row, visit, `${path}[${block.slug}]`)
      }
    } else if ('flattenedFields' in field) {
      walkFieldValues(field.flattenedFields, value, visit, path)
    }
  }
}
