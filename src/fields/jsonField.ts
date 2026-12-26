import type { JSONSchema4 } from 'json-schema'
import type { JSONField } from 'payload'

import { toKebabCase } from 'payload/shared'
import { z } from 'zod'

/**
 * Declares a Payload JSON column: its shape, and the four pieces of metadata that shape
 * implies. Only `schemaTitle` is load-bearing — it names the interface Payload generates
 * into `payload-types.ts`, and `title` is always set, or Payload names that interface off
 * `$id` and pins the derived URI. `uri`, `fileMatch` and `$id` reach only Monaco.
 */

/** Namespace every derived `$id` shares. Nothing dereferences it. */
const SCHEMA_URI_PREFIX = 'urn:sahajcloud:schema:'

/**
 * `z.int()` and `z.number().int()` both emit `minimum`/`maximum` at the
 * safe-integer range, and Ajv enforces them — so keeping them would make `1e21`
 * invalid on a column that accepts it today.
 */
function stripSafeIntegerBounds(ctx: { jsonSchema: Record<string, unknown> }): void {
  const schema = ctx.jsonSchema
  if (schema.type !== 'integer') return
  if (schema.minimum === Number.MIN_SAFE_INTEGER) delete schema.minimum
  if (schema.maximum === Number.MAX_SAFE_INTEGER) delete schema.maximum
}

/** Zod 4 marks every schema instance with `_zod`; a plain JSONSchema4 has no such key. */
function isZodType(shape: z.ZodType | JSONSchema4): shape is z.ZodType {
  return typeof shape === 'object' && shape !== null && '_zod' in shape
}

/**
 * Convert a Zod type to the JSON Schema Payload can use.
 *
 * **Targeted at Ajv 8, which is what Payload compiles this object with** — not at the
 * `JSONSchema4` type the field is declared as, which never reaches a validator.
 */
function fromZod(shape: z.ZodType): JSONSchema4 {
  const emitted = z.toJSONSchema(shape, {
    // Ajv 8 implements draft-07 and carries no draft-04 meta-schema, and the two spell
    // exclusive bounds differently: draft-04 emits `{ minimum: 0, exclusiveMinimum: true }`
    // for `z.number().positive()`, which Ajv refuses as `data/exclusiveMinimum must be
    // number` — so the first `.positive()`, `.gt()` or `.lt()` written would fail every save.
    target: 'draft-7',
    reused: 'inline',
    override: stripSafeIntegerBounds,
  }) as Record<string, unknown>

  // Both overloads then emit one shape. What Payload stores is a field's shape rather than
  // a standalone document, so `$id` and `title` are the only metadata that earn their place.
  delete emitted.$schema

  return emitted as JSONSchema4
}

/**
 * A declared shape as the JSON Schema Payload reads.
 *
 * Exported for `systemMetaField`, which assembles its namespaces into one shape and so cannot
 * hand each to `jsonField`. It answers a shape, never a field, so the rule below still holds.
 */
export function toJsonSchema(shape: JSONSchema4 | z.ZodType): JSONSchema4 {
  return isZodType(shape) ? fromZod(shape) : shape
}

export type JsonFieldOptions = Omit<JSONField, 'jsonSchema' | 'type'> & {
  /**
   * The column's shape. A Zod type declares it inline at the field it belongs
   * to. A raw {@link JSONSchema4} is for a shape **assembled as data** —
   * properties built by `Object.fromEntries`, `enum`s spliced from a const
   * array — which round-tripping through Zod would only convert back.
   */
  schema: JSONSchema4 | z.ZodType
  /**
   * Names the generated interface in `payload-types.ts`, and derives the
   * schema's `uri`, `fileMatch` and `$id`. PascalCase.
   *
   * Not `title`: every neighbouring key here is admin-facing field config, and
   * this one names a type.
   */
  schemaTitle: string
}

/**
 * Declare a JSON column — its shape, and everything that shape implies.
 *
 * The whole field comes back and no bare `jsonSchema` is obtainable: a column's metadata
 * settles the moment its shape is written down, so building the field elsewhere leaves
 * five lines a caller can only get wrong.
 */
export function jsonField({ schema, schemaTitle, ...field }: JsonFieldOptions): JSONField {
  const slug = toKebabCase(schemaTitle)
  if (!slug)
    throw new Error(`jsonField: a schemaTitle is required, got ${JSON.stringify(schemaTitle)}`)

  const uri = `${SCHEMA_URI_PREFIX}${slug}`
  const body = toJsonSchema(schema)

  return { ...field, type: 'json', jsonSchema: shared(uri, schemaTitle, body) }
}

/**
 * One object per distinct shape, reused by every field that declares it: **Payload names its
 * interfaces off object identity, not off `title`**, so two columns handed equal-but-separate
 * objects get `Subtitles` and `Subtitles1`. Keyed by body as well as URI, so two *different*
 * shapes on one URI stay two objects (`tests/unit/json-field-helper.spec.ts`).
 */
const interned = new Map<string, NonNullable<JSONField['jsonSchema']>>()

function shared(
  uri: string,
  title: string,
  body: JSONSchema4,
): NonNullable<JSONField['jsonSchema']> {
  // `$id` and `title` last: a raw schema carrying either of its own is being
  // migrated, and the derived pair is what the rest of this object agrees with.
  const schema = { ...body, $id: uri, title }
  const key = JSON.stringify(schema)

  const already = interned.get(key)
  if (already) return already

  const built = { uri, fileMatch: [uri], schema }
  interned.set(key, built)
  return built
}
