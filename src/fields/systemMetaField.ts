import type { JSONSchema4 } from 'json-schema'
import type { JSONField } from 'payload'

import { z } from 'zod'

import { fromZod, isZodType, jsonField } from './jsonField'

/**
 * The namespaced home for system-managed, non-editable, **non-indexable** values: vote
 * tallies, counters, anything a hook maintains that nothing needs to `where` on — a namespace
 * here, never a column. The shape is declared, so Payload generates the type and validates
 * on write.
 *
 * Never writable through the API, on create as much as on update: a seeded namespace is as much
 * the system's word as a written one. System writers pass `overrideAccess`, skipping field
 * access; for everyone else Payload *deletes the key from the patch* rather than nulling the
 * column (`beforeValidate/promise.js`), so a save that never rendered the field cannot wipe it.
 */
export function systemMetaField(options: {
  /** Names the generated interface in `payload-types.ts`, and derives the schema's URI. */
  schemaTitle: string
  /**
   * One entry per namespace, e.g. `{ communityFeedback: { … } }`.
   *
   * ⚠ **A namespace's own `title` is what names its generated interface**, since it sits under a
   * property rather than at a field of its own; without one its shape is inlined into the
   * parent's. Zod carries it through `.meta({ title })`.
   */
  namespaces: Record<string, JSONSchema4 | z.ZodType>
  /** Extra admin config merged over the defaults (e.g. `condition`). */
  admin?: JSONField['admin']
}): JSONField {
  return jsonField({
    name: 'systemMeta',
    schemaTitle: options.schemaTitle,
    schema: {
      type: 'object',
      additionalProperties: false,
      properties: Object.fromEntries(
        Object.entries(options.namespaces).map(([name, shape]) => [
          name,
          isZodType(shape) ? fromZod(shape) : shape,
        ]),
      ),
    },
    access: { create: () => false, update: () => false },
    admin: {
      readOnly: true,
      description: 'System-managed metadata. Written by hooks, never by hand.',
      ...options.admin,
    },
  })
}
