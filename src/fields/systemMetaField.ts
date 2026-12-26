import type { JSONSchema4 } from 'json-schema'
import type { JSONField } from 'payload'

import { jsonField } from './jsonField'

/**
 * The namespaced home for system-managed, non-editable, **non-indexable** values: vote
 * tallies, counters, anything a hook maintains that nothing needs to `where` on — a namespace
 * here, never a column.
 *
 * The shape is a **JSON Schema**, so no hand-written guard is needed: Payload generates the
 * exact TypeScript type into `payload-types.ts` and validates on write.
 *
 * Never writable through the API, on create as much as on update — a seeded namespace is as
 * much the system's word as a written one, and `Clients.systemMeta.pages` is the sole source of
 * a published canonical URL. System writers pass `overrideAccess`, skipping field access; for
 * everyone else Payload *deletes the key from the patch* rather than nulling the column
 * (`beforeValidate/promise.js`), so a save that never rendered the field cannot wipe it.
 */
export function systemMetaField(options: {
  /** Names the generated interface in `payload-types.ts`, and derives the schema's URI. */
  schemaTitle: string
  /** One entry per namespace, e.g. `{ communityFeedback: { … } }`. */
  namespaces: Record<string, JSONSchema4>
  /** Extra admin config merged over the defaults (e.g. `condition`). */
  admin?: JSONField['admin']
}): JSONField {
  return jsonField({
    name: 'systemMeta',
    schemaTitle: options.schemaTitle,
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: options.namespaces,
    },
    access: { create: () => false, update: () => false },
    admin: {
      readOnly: true,
      description: 'System-managed metadata. Written by hooks, never by hand.',
      ...options.admin,
    },
  })
}
