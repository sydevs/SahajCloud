import type { JsonFieldOptions } from './jsonField'
import type {
  CollapsibleField,
  Field,
  GroupField,
  JSONField,
  RichTextField,
  TabsField,
  UIField,
} from 'payload'

import { json as validateJson, toWords } from 'payload/shared'

import { basicRichTextEditor } from '@/lib/richEditor'
import {
  collectTranslationLeaves,
  leafPath,
  type GroupSchema,
  type LeafPropertySchema,
  type RichTextPropertySchema,
  type StringPropertySchema,
  type TranslationsSchema,
} from '@/lib/translations/catalog'
import { pluralStorageKeys } from '@/lib/translations/pluralCategories'

import { jsonField } from './jsonField'
import { previewTargetField } from './previewTargetField'

// --- Types ---

/** One entry per string-typed key in a leaf group, read by TranslationsRow. */
export interface SchemaEntry {
  key: string
  description: string
  /** Character limit for the key's UI slot; see `StringPropertySchema`. */
  maxLength?: number
  /** When true, `maxLength` blocks the save; see `StringPropertySchema`. */
  strict?: true
  /** When true, this key holds a CLDR plural family; see `StringPropertySchema`. */
  plural?: boolean
}

// --- Type guards ---

function isGroupSchema(prop: LeafPropertySchema | GroupSchema | undefined): prop is GroupSchema {
  return !!prop && prop.type === 'object'
}

function isStringProp(prop: LeafPropertySchema | GroupSchema): prop is StringPropertySchema {
  return prop.type === 'string'
}

function isRichTextProp(prop: LeafPropertySchema | GroupSchema): prop is RichTextPropertySchema {
  return prop.type === 'richText'
}

// --- Helpers ---

function createScreenshotField(
  groupSlug: string,
  groupSchema: GroupSchema,
  globalSlug: string,
): UIField | null {
  const screenshot = groupSchema.screenshot
  if (!screenshot) return null

  return {
    name: `${groupSlug}__screenshot`,
    type: 'ui',
    admin: {
      components: { Field: '@/components/admin/TabScreenshot' },
      custom: {
        screenshot,
        caption: groupSchema.description,
        globalSlug,
      },
    },
  }
}

/** `page_tags` -> `Page Tags`. Every tab's label. */
function slugLabel(slug: string): string {
  return toWords(slug.replace(/_/g, '-'))
}

/** `sy-atlas-translations` + `emails` -> `SyAtlasTranslationsEmails`. */
function pascalCase(...segments: (string | undefined)[]): string {
  return segments
    .filter((segment): segment is string => !!segment)
    .flatMap((segment) => segment.split(/[-_]/))
    .filter((word) => word.length > 0)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join('')
}

/**
 * The JSON Schema for one leaf group's strings blob. It buys a **named interface** per group
 * in `payload-types.ts`, and Ajv enforcing the shape on write.
 *
 * No property is `required`: Payload validates a stored column on every save of its document,
 * so one would strand every locale not yet translated.
 */
function stringsSchema({
  fieldName,
  globalSlug,
  parentGroup,
  stringProps,
}: {
  fieldName: string
  globalSlug: string
  parentGroup?: string
  stringProps: [string, StringPropertySchema][]
}): Pick<JsonFieldOptions, 'schema' | 'schemaTitle'> {
  const schemaTitle = `${pascalCase(globalSlug, parentGroup, fieldName)}Strings`

  const properties: Record<string, { type: 'string'; description?: string; maxLength?: number }> =
    {}
  for (const [key, prop] of stringProps) {
    // Only standard JSON Schema keywords: Payload runs Ajv 8 in strict mode, where an unknown
    // keyword throws at validate time rather than at boot, so `plural`, `screenshot` and
    // `strict` must never leak in. `default` is standard but stays out too — under
    // `useDefaults` Ajv writes it into the data it validates, storing copy nobody typed.
    const property = {
      type: 'string' as const,
      ...(prop.description ? { description: prop.description } : {}),
      // Only for a `strict` key: an advisory limit would block the save on keys already over it.
      ...(prop.strict === true && typeof prop.maxLength === 'number'
        ? { maxLength: prop.maxLength }
        : {}),
    }
    // A plural key contributes its expanded CLDR family instead of itself.
    for (const storageKey of prop.plural === true ? pluralStorageKeys(key) : [key]) {
      properties[storageKey] = property
    }
  }

  // Raw JSON Schema rather than Zod: `properties` is assembled as data, which
  // Zod would only convert back.
  return {
    schemaTitle,
    schema: {
      type: 'object',
      // ⚠ **The shape stays open, whatever the group declares.** A site owns the keys it
      // reads, so its sync commit can retire one while every locale still holds it — and a
      // closed shape would make Payload refuse every later save of the global, the save that
      // removes the key included (`src/globals/AGENTS.md`).
      additionalProperties: true,
      properties,
    },
  }
}

/**
 * One localized JSON field per leaf group, holding that group's string keys as flat
 * `{ key: value }` pairs. RichText keys become sibling richText fields at the same level.
 */
function createStringsJsonField(
  fieldName: string,
  group: GroupSchema,
  globalSlug: string,
  parentGroup?: string,
): JSONField {
  const stringProps = Object.entries(group.properties || {}).filter(
    (entry): entry is [string, StringPropertySchema] => isStringProp(entry[1]),
  )
  const schemaEntries: SchemaEntry[] = stringProps.map(([key, prop]) => ({
    key,
    description: prop.description || '',
    maxLength: prop.maxLength,
    strict: prop.strict === true ? true : undefined,
    plural: prop.plural === true ? true : undefined,
  }))

  return jsonField({
    name: fieldName,
    ...stringsSchema({
      fieldName,
      globalSlug,
      parentGroup,
      stringProps,
    }),
    localized: true,
    label: false,
    admin: {
      components: { Field: '@/components/admin/TranslationsRow' },
      custom: {
        schemaEntries,
        globalSlug,
        parentGroup,
      },
    },
    // Composes Payload's built-in validator, and must never replace it: supplying a
    // `validate` replaces the built-in `json` one, the only thing bound to `jsonSchema`, so a
    // hand-rolled rule would switch the whole schema off with nothing to show for it
    // (`src/collections/AGENTS.md`).
    validate: (value, args) => {
      // The one rule the built-in does not reach: it short-circuits on an "empty" value, and
      // `[]` counts as empty (`payload/dist/fields/validations.js`), so an array would land in
      // a column whose generated type is an object.
      if (Array.isArray(value)) return 'Value must be a JSON object'
      return validateJson(value, args)
    },
  })
}

/** The Description slot carries the translation title and English reference. */
function createRichTextField(
  fieldName: string,
  translationKey: string,
  path: string,
  prop: RichTextPropertySchema,
  globalSlug: string,
): RichTextField {
  return {
    name: fieldName,
    type: 'richText',
    editor: basicRichTextEditor,
    localized: true,
    label: toWords(translationKey.replace(/_/g, '-')),
    admin: {
      description: prop.description,
      components: { Field: '@/components/admin/TranslationsRow#TranslationsRichTextField' },
      custom: {
        translationKey,
        /** The declared dotted path, which review marks and the reference are keyed by. */
        path,
        globalSlug,
        fieldType: 'richText',
      },
    },
  }
}

function createLeafFields(
  leafSlug: string,
  group: GroupSchema,
  globalSlug: string,
  parentGroup?: string,
): Field[] {
  const screenshot = createScreenshotField(leafSlug, group, globalSlug)
  const props = Object.entries(group.properties || {})
  const hasStringKeys = props.some(([, p]) => isStringProp(p))
  const richTextEntries = props.filter((entry): entry is [string, RichTextPropertySchema] =>
    isRichTextProp(entry[1]),
  )

  const fields: Field[] = []
  if (hasStringKeys) {
    fields.push(createStringsJsonField(leafSlug, group, globalSlug, parentGroup))
  }
  // Each richText key becomes a column named `<parentGroup>_<leafSlug>_<key>`, which the
  // versions table prefixes with `version_`, so keep that base name ≤ 55 of Postgres's 63
  // bytes — past it the version column truncates silently and dev `push:true` emits an
  // impossible self-colliding `RENAME COLUMN` on boot. String keys share one JSON blob.
  for (const [key, prop] of richTextEntries) {
    const path = leafPath(parentGroup ?? null, leafSlug, key)
    fields.push(createRichTextField(`${leafSlug}_${key}`, key, path, prop, globalSlug))
  }

  return [...(screenshot ? [screenshot] : []), ...fields]
}

// --- Main: buildTranslationTabs ---

/** Every key a tab holds, with the form path of the field its value is in. */
function tabKeys(groupSlug: string, groupSchema: GroupSchema) {
  return collectTranslationLeaves({
    properties: { [groupSlug]: groupSchema },
  }).map((leaf) => ({
    path: leaf.path,
    field: leaf.groupField ? `${leaf.groupField}.${leaf.fieldName}` : leaf.fieldName,
    innerKey: leaf.innerKey,
    plural: leaf.plural,
  }))
}

/** The tab's review bar (`TranslationsReviewBar`). */
function reviewBarField(groupSlug: string, groupSchema: GroupSchema, globalSlug: string): UIField {
  return {
    name: `${groupSlug}__review_bar`,
    type: 'ui',
    admin: {
      components: { Field: '@/components/admin/TranslationsRow#TranslationsReviewBar' },
      custom: { globalSlug, keys: tabKeys(groupSlug, groupSchema) },
    },
  }
}

/**
 * The global's review progress (`TranslationsProgress`), placed above its
 * tabs: every tab's keys, in tab order, so it can count each tab's.
 */
export function translationsProgressField(schema: TranslationsSchema, globalSlug: string): UIField {
  const tabs = Object.entries(schema.properties || {})
    .filter(([groupSlug]) => groupSlug.trim().length > 0)
    .map(([groupSlug, groupSchema]) => ({ keys: tabKeys(groupSlug, groupSchema) }))
  return {
    name: 'review_progress',
    type: 'ui',
    admin: {
      components: { Field: '@/components/admin/TranslationsRow#TranslationsProgress' },
      custom: { globalSlug, tabs },
    },
  }
}

/**
 * One tab per top-level group.
 *
 * A group holding sub-groups wraps them in a Payload group named after the tab
 * slug, so the API response is namespaced (`{ onboarding: { welcome: {…} } }`)
 * rather than flat. The column name is `<tab>_<sub>` either way.
 *
 * One JSON field per leaf group rather than a column per key: that keeps the
 * per-row UX while staying under SQLite's `json_array()` argument limit.
 */
export function buildTranslationTabs(
  schema: TranslationsSchema,
  globalSlug: string,
): TabsField['tabs'] {
  const properties = schema.properties || {}

  return Object.entries(properties)
    .filter(([groupSlug]) => groupSlug.trim().length > 0)
    .map(([groupSlug, groupSchema]) => {
      const groupProps = groupSchema.properties || {}
      const subgroups = Object.entries(groupProps).filter((entry): entry is [string, GroupSchema] =>
        isGroupSchema(entry[1]),
      )
      // First in the tab, so the panel repoints as the tab opens rather than
      // after the translator has scrolled.
      const previewFields = [
        ...(groupSchema.preview
          ? [previewTargetField(groupSchema.preview, `${groupSlug}__preview_target`)]
          : []),
        reviewBarField(groupSlug, groupSchema, globalSlug),
      ]

      if (subgroups.length > 0) {
        // A collapsible, not an inner tab row: tabs inside tabs hide every
        // sub-group but one, which is the wrong shape for a translator working
        // down a page.
        const collapsibles: CollapsibleField[] = subgroups.map(([subSlug, subSchema]) => ({
          type: 'collapsible',
          label: slugLabel(subSlug),
          admin: {
            ...(subSchema.description ? { description: subSchema.description } : {}),
            initCollapsed: false,
          },
          fields: createLeafFields(subSlug, subSchema, globalSlug, groupSlug),
        }))
        const groupField: GroupField = {
          name: groupSlug,
          type: 'group',
          label: false,
          fields: collapsibles,
        }
        return {
          label: slugLabel(groupSlug),
          description: groupSchema.description,
          fields: [...previewFields, groupField],
        }
      }

      return {
        label: slugLabel(groupSlug),
        description: groupSchema.description,
        fields: [...previewFields, ...createLeafFields(groupSlug, groupSchema, globalSlug)],
      }
    })
}
