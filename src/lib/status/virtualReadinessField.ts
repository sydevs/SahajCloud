import type { ComputeFn } from './types'
import type { JSONField } from 'payload'

import { z } from 'zod'

import { jsonField } from '@/fields/jsonField'

/** `{ total, passing }`, the shape every summary in the report uses. */
const summarySchema = z.strictObject({ total: z.number(), passing: z.number() })

/** `GroupCounter` — the "X of Y" header counter. */
const counterSchema = z.strictObject({ current: z.number(), total: z.number() })

/** `CheckResult` — a stable key plus its outcome. */
const checkResultSchema = z.strictObject({
  key: z.string(),
  passed: z.boolean(),
  counter: counterSchema.optional(),
})

/** One row of a `documents` group, or one item of an `aggregate` group. */
const documentReportSchema = z.strictObject({
  id: z.union([z.int(), z.string()]),
  label: z.string(),
  checks: z.array(checkResultSchema),
})

/**
 * The JSON-Schema twin of `ReadinessReport` in `./types`, pinned to it by
 * `readiness-field.spec.ts`. Groups are `oneOf` so the `type` discriminator
 * survives into the generated type. Closed throughout: the column is virtual
 * and its `afterRead` the only writer, so no row exists under an older shape.
 */
const readinessReportZodSchema = z.strictObject({
  groups: z.array(
    z.union([
      z.strictObject({
        type: z.literal('documents'),
        key: z.string(),
        optional: z.boolean().optional(),
        documents: z.array(documentReportSchema),
        summary: summarySchema,
        passing: z.boolean(),
        counter: counterSchema,
      }),
      z.strictObject({
        type: z.literal('aggregate'),
        key: z.string(),
        optional: z.boolean().optional(),
        passed: z.boolean(),
        actual: z.number(),
        threshold: z.number(),
        items: z.array(documentReportSchema).optional(),
        passing: z.boolean(),
        counter: counterSchema,
      }),
      z.strictObject({
        type: z.literal('errored'),
        key: z.string(),
        optional: z.boolean().optional(),
        error: z.string(),
        passing: z.literal(false),
        // Errored groups have no counter.
        counter: z.null(),
      }),
    ]),
  ),
  summary: summarySchema,
  optionalSummary: summarySchema.optional(),
  passing: z.boolean(),
  progress: z.strictObject({ passing: z.number(), total: z.number() }),
})

export interface ReadinessFieldAdminCustom {
  sectionMetadata: {
    key: string
    index: number
    label: string
    description: string
    tutorialLink: string | null
  }
  groupsMetadata: Record<
    string,
    {
      label: string
      description: string
      rowDisplay?: 'all' | 'summarize-excess' | 'collapse-passing'
    }
  >
  checksMetadata: Record<string, { label: string; description: string }>
  groupKeyToCollection: Record<string, string | null>
  groupKeyToGlobal: Record<string, string | null>
  configFallback: { type: 'global'; slug: string } | null
}

/**
 * Path that PayloadCMS resolves through the import map; component lives at
 * src/components/admin/ReadinessField/index.ts.
 */
export const READINESS_FIELD_COMPONENT_PATH = '@/components/admin/ReadinessField'

/**
 * Build a per-section virtual JSON field that computes a `ReadinessReport`
 * via `afterRead` on every read. Generic on `TConfig`: each project's status
 * global brings its own config shape and `extractConfig` extractor.
 */
export function virtualReadinessField<TConfig>(
  name: string,
  compute: ComputeFn<TConfig>,
  extractConfig: (data: unknown) => TConfig,
  adminCustom: ReadinessFieldAdminCustom,
): JSONField {
  return jsonField({
    // Virtual: written by the hook below, never stored. The schema mirrors
    // `ReadinessReport` in `./types`. See `src/collections/AGENTS.md`.
    name,
    virtual: true,
    // Named above rather than written out here: a three-branch group union
    // nested in a report is past what a reader can take in beside a field.
    schemaTitle: 'ReadinessReport',
    schema: readinessReportZodSchema,
    localized: true,
    // The custom component renders the section header inline. Hiding the
    // default field label keeps Payload from rendering a duplicate title
    // above each Collapsible.
    label: false,
    admin: {
      readOnly: true,
      description: `Computed launch-readiness report for the ${name} section in the current locale.`,
      components: {
        Field: READINESS_FIELD_COMPONENT_PATH,
      },
      custom: adminCustom as unknown as Record<string, unknown>,
    },
    hooks: {
      afterRead: [
        async ({ data, req }) => {
          const locale = req.locale
          // `all` would fan the compute out per locale inside one read; callers
          // iterate locales themselves.
          if (!locale || locale === 'all') return null
          // The global's own document, never a recursive `findGlobal` — that
          // would re-enter this hook chain.
          const config = extractConfig(data)
          return compute(req.payload, locale, config, req)
        },
      ],
    },
  })
}
