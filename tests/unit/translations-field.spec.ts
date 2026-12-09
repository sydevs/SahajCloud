/**
 * Tests for contentTabs() — the factory that converts a nested JSON
 * schema into PayloadCMS tabs. After issue #414 each leaf group emits one
 * localized JSON field (for its string keys, rendered as rows by
 * TranslationsRow) plus one richText field per richText key. The legacy
 * `group` wrapper and `strings` sub-field are gone.
 *
 * Why JSON-per-leaf instead of a column-per-key: this design dates to
 * Cloudflare D1 (SQLite), whose `json_array()` argument limit (~100) broke
 * `findGlobal` once a global had too many flat localized columns.
 * wm-app-translations has ~478 leaf keys, well past what a column-per-key
 * design allows. The shape carried over unchanged after the move to Postgres.
 */
import type { Field } from 'payload'

import { createClientField } from 'payload'
import { describe, expect, it } from 'vitest'

import {
  buildTranslationTabs,
  translationsProgressField,
  type SchemaEntry,
} from '@/fields/translationsField'
import type { TranslationsSchema } from '@/lib/translations/catalog'

/** The emitted JSON Schema, as much of it as these assertions read. */
interface JsonSchemaObject {
  $id: string
  title: string
  type: string
  additionalProperties: boolean
  required?: string[]
  properties: Record<string, { type: string; description?: string; maxLength?: number }>
}

/**
 * The tabs without each tab's review bar, so the cases below index the fields
 * they are about. The bar has its own cases at the end of this file.
 */
function contentTabs(...args: Parameters<typeof buildTranslationTabs>) {
  return buildTranslationTabs(...args).map((tab) => ({
    ...tab,
    fields: tab.fields.filter(
      (field) => !('name' in field && field.name?.endsWith('__review_bar')),
    ),
  })) as ReturnType<typeof buildTranslationTabs>
}

describe('buildTranslationTabs', () => {
  describe('tab generation', () => {
    it('emits one tab per top-level group with Title-Case labels', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          common: {
            type: 'object',
            description: 'Common strings',
            properties: { loading: { type: 'string', description: 'Loading text' } },
          },
          user_settings: {
            type: 'object',
            description: 'Settings',
            properties: { language: { type: 'string', description: 'Language' } },
          },
        },
      }

      const tabs = contentTabs(schema, 'test-translations')

      expect(tabs).toHaveLength(2)
      expect(tabs[0].label).toBe('Common')
      expect(tabs[0].description).toBe('Common strings')
      expect(tabs[1].label).toBe('User Settings')
    })

    it('returns no tabs for empty schemas', () => {
      expect(contentTabs({ type: 'object' }, 'x')).toHaveLength(0)
      expect(contentTabs({ type: 'object', properties: {} }, 'x')).toHaveLength(0)
    })
  })

  describe('per-leaf-group JSON field', () => {
    it('names the JSON field after the leaf slug — no `strings` sub-field', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          welcome: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Title' },
              subtitle: { type: 'string', description: 'Subtitle' },
            },
          },
        },
      }

      const tabs = contentTabs(schema, 'test')
      const fields = tabs[0].fields as Array<{ name: string; type: string }>
      expect(fields).toHaveLength(1)
      expect(fields[0]).toMatchObject({ name: 'welcome', type: 'json' })
    })

    it('wraps nested groups in a group named after the tab slug, one collapsible per sub-group', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          onboarding: {
            type: 'object',
            properties: {
              welcome: {
                type: 'object',
                properties: { title: { type: 'string', description: 't' } },
              },
              name: {
                type: 'object',
                properties: { placeholder: { type: 'string', description: 'p' } },
              },
            },
          },
        },
      }

      const tabs = contentTabs(schema, 'test')
      const group = tabs[0].fields[0] as unknown as {
        type: 'group'
        name: string
        fields: Array<{
          type: string
          label: string
          admin?: { initCollapsed?: boolean }
          fields: Array<{ name: string }>
        }>
      }

      expect(group.type).toBe('group')
      expect(group.name).toBe('onboarding')

      // Collapsibles, not an inner tabs row (#705). Tabs inside tabs hide every
      // sub-group but one, which is the wrong shape for a translator working
      // down a page. The data path is `onboarding.welcome` either way, so this
      // is presentational only and needs no migration.
      const collapsibles = group.fields
      expect(collapsibles.map((f) => f.type)).toEqual(['collapsible', 'collapsible'])
      expect(collapsibles.map((f) => f.label)).toEqual(['Welcome', 'Name'])
      expect(collapsibles[0].fields[0].name).toBe('welcome')
      expect(collapsibles[1].fields[0].name).toBe('name')
      expect(collapsibles.every((f) => f.admin?.initCollapsed === false)).toBe(true)
    })

    it('emits TranslationsRow as the Field component, with schemaEntries + globalSlug in admin.custom', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          common: {
            type: 'object',
            properties: {
              loading: { type: 'string', description: 'Loading text' },
              error: { type: 'string', description: 'Error message' },
            },
          },
        },
      }

      const tabs = contentTabs(schema, 'wm-app-translations')
      const field = tabs[0].fields[0] as {
        admin?: {
          components?: { Field?: string }
          custom?: { schemaEntries?: SchemaEntry[]; globalSlug?: string }
        }
      }
      expect(field.admin?.components?.Field).toBe('@/components/admin/TranslationsRow')
      expect(field.admin?.custom?.globalSlug).toBe('wm-app-translations')
      expect(field.admin?.custom?.schemaEntries).toEqual([
        { key: 'loading', description: 'Loading text' },
        { key: 'error', description: 'Error message' },
      ])
    })

    it('threads a per-key maxLength into schemaEntries (undefined when unset)', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          emails: {
            type: 'object',
            properties: {
              online_cta: { type: 'string', description: 'Join button', maxLength: 28 },
              footer_reason: { type: 'string', description: 'Why you got this' },
            },
          },
        },
      }

      const tabs = contentTabs(schema, 'sy-atlas-translations')
      const field = tabs[0].fields[0] as {
        admin?: { custom?: { schemaEntries?: SchemaEntry[] } }
      }
      const entries = field.admin?.custom?.schemaEntries ?? []
      expect(entries.find((e) => e.key === 'online_cta')?.maxLength).toBe(28)
      // A key with no limit carries none — not a default.
      expect(entries.find((e) => e.key === 'footer_reason')?.maxLength).toBeUndefined()
    })

    it('expands a plural key into its CLDR family for storage + validation', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          emails: {
            type: 'object',
            properties: {
              sessions_count: {
                type: 'string',
                plural: true,
                maxLength: 18,
                description: 'Session count',
              },
            },
          },
        },
      }

      const tabs = contentTabs(schema, 'sy-atlas-translations')
      const field = tabs[0].fields[0] as {
        admin?: { custom?: { schemaEntries?: SchemaEntry[] } }
        jsonSchema?: { schema: JsonSchemaObject }
      }

      // One grouped entry, flagged plural — the admin expands it per locale.
      expect(field.admin?.custom?.schemaEntries).toEqual([
        {
          key: 'sessions_count',
          description: 'Session count',
          maxLength: 18,
          strict: undefined,
          plural: true,
        },
      ])

      // Storage, and therefore validation, sees the expanded category keys and
      // not the bare base — the base would be an unknown key.
      expect(Object.keys(field.jsonSchema!.schema.properties)).toEqual([
        'sessions_count_one',
        'sessions_count_few',
        'sessions_count_many',
        'sessions_count_other',
      ])
    })

    // Supplying a `validate` REPLACES Payload's built-in `json` validator, which
    // is the one bound to `jsonSchema`. The one here therefore COMPOSES it: it
    // adds back the array check the built-in short-circuits past, then
    // delegates. A validate that did not delegate would switch the schema off.
    it('sets localized: true, a jsonSchema, and a validate that composes the built-in', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          common: {
            type: 'object',
            properties: { loading: { type: 'string', description: 'L' } },
          },
        },
      }

      const tabs = contentTabs(schema, 'test')
      const field = tabs[0].fields[0] as {
        localized?: boolean
        jsonSchema?: unknown
        validate?: unknown
      }
      expect(field.localized).toBe(true)
      expect(field.jsonSchema).toBeDefined()

      // `[]` is the gap: Payload's built-in short-circuits on an "empty" value
      // and counts an empty array as empty, so an array would reach a column
      // whose generated type is an object.
      const validate = field.validate as (v: unknown, args: unknown) => unknown
      expect(validate([], {})).toMatch(/must be a JSON object/)
      // Anything else is the built-in's answer, not ours — `undefined` is
      // accepted, which is what the built-in returns for an empty value.
      expect(validate(undefined, { req: { t: () => '' } })).toBe(true)
    })

    it('omits the JSON field when a leaf contains only richText keys', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          legal: {
            type: 'object',
            properties: { body: { type: 'richText', description: 'Body' } },
          },
        },
      }

      const tabs = contentTabs(schema, 'test')
      const fields = tabs[0].fields as Array<{ name: string; type: string }>
      expect(fields).toHaveLength(1)
      expect(fields[0]).toMatchObject({ name: 'legal_body', type: 'richText' })
      expect(fields.find((f) => f.type === 'json')).toBeUndefined()
    })
  })

  describe('richText sibling fields', () => {
    it('emits one richText field per richText key, named <leafSlug>_<key>', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          welcome: {
            type: 'object',
            properties: {
              title: { type: 'string', description: 'Title' },
              legal_disclaimer: { type: 'richText', description: 'Disclaimer' },
              consent_intro: { type: 'richText', description: 'Intro' },
            },
          },
        },
      }

      const tabs = contentTabs(schema, 'test')
      const fields = tabs[0].fields as Array<{ name: string; type: string }>

      expect(fields.map((f) => ({ name: f.name, type: f.type }))).toEqual([
        { name: 'welcome', type: 'json' },
        { name: 'welcome_legal_disclaimer', type: 'richText' },
        { name: 'welcome_consent_intro', type: 'richText' },
      ])
      expect(fields.find((f) => f.type === 'group')).toBeUndefined()
    })

    it('registers TranslationsRichTextField as the Field component', () => {
      const schema: TranslationsSchema = {
        type: 'object',
        properties: {
          welcome: {
            type: 'object',
            properties: { body: { type: 'richText', description: 'Body' } },
          },
        },
      }

      const tabs = contentTabs(schema, 'wm-app-translations')
      const field = tabs[0].fields[0] as {
        admin?: {
          components?: { Field?: string }
          custom?: { translationKey?: string; globalSlug?: string; fieldType?: string }
        }
      }
      expect(field.admin?.components?.Field).toBe(
        '@/components/admin/TranslationsRow#TranslationsRichTextField',
      )
      expect(field.admin?.custom).toMatchObject({
        translationKey: 'body',
        globalSlug: 'wm-app-translations',
        fieldType: 'richText',
      })
    })
  })

  describe('screenshot field', () => {
    it('emits a UI field when the leaf group declares a screenshot', () => {
      const tabs = contentTabs(
        {
          type: 'object',
          properties: {
            welcome: {
              type: 'object',
              screenshot: 'https://figma.example/file?node-id=1-1',
              properties: { title: { type: 'string', description: 't' } },
            },
          },
        },
        'test',
      )
      const fields = tabs[0].fields as Array<{ name: string; type: string }>
      expect(fields[0]).toMatchObject({ name: 'welcome__screenshot', type: 'ui' })
      expect(fields[1]).toMatchObject({ name: 'welcome', type: 'json' })
    })
  })

  /**
   * The preview target (#708). A tab's declaration is the only way the client
   * learns which view a translator is looking at — `admin.livePreview.url` runs
   * on the server and never sees the open tab.
   */
  describe('preview target field', () => {
    const withPreview: TranslationsSchema = {
      type: 'object',
      properties: {
        search: {
          type: 'object',
          preview: { path: '/search' },
          properties: { title: { type: 'string', description: 't' } },
        },
        emails: {
          type: 'object',
          properties: { subject: { type: 'string', description: 's' } },
        },
        filters: {
          type: 'object',
          preview: { path: '/filters' },
          properties: {
            day: { type: 'object', properties: { label: { type: 'string', description: 'l' } } },
          },
        },
      },
    }

    it('injects the field first in a tab that declares a preview', () => {
      const [search] = contentTabs(withPreview, 'sy-atlas-translations')
      const fields = search!.fields as Array<{ name: string; type: string }>

      expect(fields[0]).toMatchObject({ name: 'search__preview_target', type: 'ui' })
      expect(fields[1]).toMatchObject({ name: 'search', type: 'json' })
    })

    it('injects nothing in a tab that declares none', () => {
      const [, emails] = contentTabs(withPreview, 'sy-atlas-translations')
      const fields = emails!.fields as Array<{ name: string; type: string }>

      expect(fields.some((field) => field.type === 'ui')).toBe(false)
    })

    // A nested tab wraps its sub-groups in a Payload group. The target still
    // belongs to the tab, outside that wrapper — a collapsed sub-group mounts
    // its own fields, so one placed inside would fire for every sub-group.
    it('sits outside the group wrapper on a nested tab', () => {
      const [, , filters] = contentTabs(withPreview, 'sy-atlas-translations')
      const fields = filters!.fields as Array<{ name: string; type: string }>

      expect(fields[0]).toMatchObject({ name: 'filters__preview_target', type: 'ui' })
      expect(fields[1]).toMatchObject({ name: 'filters', type: 'group' })
    })

    it('reaches the browser under admin.custom, carrying data and no function', () => {
      const [search] = contentTabs(withPreview, 'sy-atlas-translations')
      const field = (search!.fields as Field[])[0]!

      const toClient = (input: Field) =>
        createClientField({
          defaultIDType: 'number',
          field: input,
          i18n: { t: (key: string) => key } as never,
          importMap: {},
        }) as { admin?: { custom?: { previewTarget?: unknown } }; custom?: unknown }

      expect(toClient(field).admin?.custom?.previewTarget).toEqual({ path: '/search' })

      // Why it has to be `admin.custom`: the same declaration one level up is
      // stripped on its way to the browser, and the component would find
      // nothing.
      expect(
        toClient({ ...field, custom: { previewTarget: { path: '/search' } } }).custom,
      ).toBeUndefined()

      // Serialized, so it can hold data and never a function.
      const custom = toClient(field).admin!.custom
      expect(JSON.parse(JSON.stringify(custom))).toEqual(custom)
    })
  })

  describe('jsonSchema on the JSON field', () => {
    function getSchema(schema: TranslationsSchema, fieldName: string): JsonSchemaObject {
      const tabs = contentTabs(schema, 'sy-atlas-translations')
      const field = tabs[0].fields.find(
        (f) => 'name' in f && (f as { name?: string }).name === fieldName,
      ) as { jsonSchema?: { uri: string; fileMatch: string[]; schema: JsonSchemaObject } }
      if (!field?.jsonSchema) throw new Error(`No jsonSchema on field "${fieldName}"`)
      expect(field.jsonSchema.fileMatch).toEqual([field.jsonSchema.uri])
      expect(field.jsonSchema.schema.$id).toBe(field.jsonSchema.uri)
      return field.jsonSchema.schema
    }

    const baseSchema: TranslationsSchema = {
      type: 'object',
      properties: {
        common: {
          type: 'object',
          additionalProperties: false,
          properties: {
            loading: { type: 'string', description: 'L' },
            error: { type: 'string', description: 'E' },
          },
        },
      },
    }

    it('declares every string key, typed and described', () => {
      expect(getSchema(baseSchema, 'common').properties).toEqual({
        loading: { type: 'string', description: 'L' },
        error: { type: 'string', description: 'E' },
      })
    })

    // Payload validates a stored column on EVERY save of its document. A
    // `required` key would make a locale that predates it unsaveable, on a save
    // that never touched translations.
    it('marks no property required, so a partial locale still saves', () => {
      expect(getSchema(baseSchema, 'common').required).toBeUndefined()
    })

    // A site retires a key in a sync commit, while every locale still holds it.
    // A closed shape would make Payload refuse every later save of the global —
    // the save that would remove the key included — so the producer's own
    // `additionalProperties: false` is not ours to honour.
    it('leaves the shape open, whatever the group declares', () => {
      expect(baseSchema.properties?.common).toHaveProperty('additionalProperties', false)
      expect(getSchema(baseSchema, 'common').additionalProperties).toBe(true)
    })

    // Advisory by default: emitting the limit would turn every key already over
    // it into a refused save, on a document nobody edited.
    it('emits maxLength only for a strict key', () => {
      const limits: TranslationsSchema = {
        type: 'object',
        properties: {
          emails: {
            type: 'object',
            properties: {
              advisory: { type: 'string', description: 'A', maxLength: 28 },
              blocking: { type: 'string', description: 'B', maxLength: 12, strict: true },
            },
          },
        },
      }
      expect(getSchema(limits, 'emails').properties).toEqual({
        advisory: { type: 'string', description: 'A' },
        blocking: { type: 'string', description: 'B', maxLength: 12 },
      })
    })

    // Payload runs Ajv 8 in strict mode, where an unknown keyword throws at
    // VALIDATE time, not at boot — so a leaked extension would surface as a
    // failed save in production rather than a failed build.
    it('leaks no non-standard keyword from the source schema', () => {
      const extended: TranslationsSchema = {
        type: 'object',
        properties: {
          emails: {
            type: 'object',
            screenshot: '/shots/emails.png',
            preview: { path: '/emails' },
            properties: {
              count: { type: 'string', description: 'C', plural: true, maxLength: 8, strict: true },
            },
          },
        },
      }
      const emitted = getSchema(extended, 'emails')
      const serialized = JSON.stringify(emitted)
      for (const keyword of ['plural', 'preview', 'screenshot', 'strict']) {
        expect(serialized).not.toContain(`"${keyword}"`)
      }
      expect(Object.keys(emitted).sort()).toEqual([
        '$id',
        'additionalProperties',
        'properties',
        'title',
        'type',
      ])
    })

    // The generated interface takes its name from `title`, so a collision would
    // silently merge two unrelated groups' types.
    it('names the interface after the global, parent group and leaf', () => {
      expect(getSchema(baseSchema, 'common').title).toBe('SyAtlasTranslationsCommonStrings')

      const nested: TranslationsSchema = {
        type: 'object',
        properties: {
          map: {
            type: 'object',
            properties: {
              a11y: { type: 'object', properties: { label: { type: 'string', description: 'L' } } },
            },
          },
        },
      }
      const tabs = contentTabs(nested, 'wm-web-translations')
      const group = tabs[0].fields[0] as {
        fields: { fields: { jsonSchema?: { schema: JsonSchemaObject } }[] }[]
      }
      expect(group.fields[0].fields[0].jsonSchema!.schema.title).toBe(
        'WmWebTranslationsMapA11yStrings',
      )
    })
  })
})

describe('the review bar', () => {
  const schema: TranslationsSchema = {
    type: 'object',
    properties: {
      welcome: {
        type: 'object',
        preview: { path: '/welcome' },
        properties: {
          title: { type: 'string', description: 'Title' },
          items: { type: 'string', plural: true, description: 'Items' },
          legal: { type: 'richText', description: 'Legal' },
        },
      },
    },
  } as never

  it('comes first in a tab, after its preview target, and names every key', () => {
    const [tab] = buildTranslationTabs(schema, 'test-translations')
    const fields = tab!.fields as Array<{
      name: string
      type: string
      admin?: { custom?: { globalSlug: string; keys: unknown[] } }
    }>

    expect(fields[0]).toMatchObject({ name: 'welcome__preview_target' })
    expect(fields[1]).toMatchObject({ name: 'welcome__review_bar', type: 'ui' })
    expect(fields[1]!.admin?.custom?.globalSlug).toBe('test-translations')
    expect(fields[1]!.admin?.custom?.keys).toEqual([
      { path: 'welcome.title', field: 'welcome', innerKey: 'title', plural: false },
      { path: 'welcome.items', field: 'welcome', innerKey: 'items', plural: true },
      { path: 'welcome.legal', field: 'welcome_legal', innerKey: null, plural: false },
    ])
  })

  it('lists the keys of every tab, in tab order, for the progress above the tabs', () => {
    const twoTabs = {
      type: 'object',
      properties: {
        ...schema.properties,
        about: { type: 'object', properties: { name: { type: 'string' } } },
      },
    } as never
    const tabs = buildTranslationTabs(twoTabs, 'test-translations')
    const progress = translationsProgressField(twoTabs, 'test-translations')
    const custom = progress.admin?.custom as { tabs: { keys: unknown[] }[] }
    const barKeys = tabs.map(
      (tab) =>
        (
          tab.fields.find((f) => 'name' in f && f.name?.endsWith('__review_bar')) as {
            admin: { custom: { keys: unknown[] } }
          }
        ).admin.custom.keys,
    )
    expect(custom.tabs.map((tab) => tab.keys)).toEqual(barKeys)
  })

  it('gives each richText field the declared path of its key', () => {
    const [tab] = buildTranslationTabs(schema, 'test-translations')
    const legal = (
      tab!.fields as Array<{ name: string; admin?: { custom?: { path?: string } } }>
    ).find((field) => field.name === 'welcome_legal')
    expect(legal?.admin?.custom?.path).toBe('welcome.legal')
  })
})
