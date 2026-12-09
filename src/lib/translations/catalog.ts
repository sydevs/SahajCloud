/**
 * Every key one translations schema declares, with where its value is stored
 * and what the schema says about it — the one declaration, and the one reading
 * of it, that the admin field builder, the resolver, the machine-file tooling,
 * the save hook and the review marks share.
 *
 * A leaf is a **declared** key: a `plural` key is one leaf whose value is a
 * family of CLDR forms, stored as `<key>_<category>`.
 */

import type { PreviewTarget } from '@/fields/previewTargetField'
import { lexicalToPlainText } from '@/lib/richEditor/lexicalToPlainText'

import {
  PLURAL_CATEGORIES,
  pluralStorageKey,
  pluralStorageKeys,
  type PluralCategory,
} from './pluralCategories'
import { lexicalToMarkdown } from './richText'

/**
 * A plural key's declared English: one value per CLDR category. English needs
 * only `one` and `other`; `pluralize()` resolves `few` and `many` to `other`.
 */
export type PluralDefault = Partial<Record<PluralCategory, string>>

/**
 * The key this one used to be called, as a dotted schema path. A migration
 * calling `renameTranslationKey` carries the stored overrides and review marks
 * across.
 */
type RenamedFrom = { renamedFrom?: string }

export interface StringPropertySchema extends RenamedFrom {
  type: 'string'
  description?: string
  /**
   * Character limit for this key's on-screen UI slot (e.g. a status chip or
   * action label). Advisory by default: the admin shows a per-row reference and
   * a non-blocking over-length warning, but an over-length string still saves.
   * Set `strict: true` beside it to make the limit block the save instead.
   * Measures the raw stored string, so limit keys with `%{...}` placeholders
   * generously — the placeholder expands or contracts at render time.
   */
  maxLength?: number
  /**
   * Turns this key's `maxLength` from advisory into blocking: the limit reaches
   * the field's JSON Schema, so Payload's own validator refuses the save.
   *
   * Use it where an over-length string breaks a layout rather than merely
   * looking untidy.
   */
  strict?: boolean
  /**
   * Marks a quantity-dependent string. The one declared key expands into the
   * CLDR plural family for storage (`<key>_one`/`_few`/`_many`/`_other`), and
   * the admin renders one grouped row of per-category inputs sharing a single
   * length counter. i18next reads the same expanded keys by their base key —
   * see `docs/rules/email.md`.
   */
  plural?: boolean
  /**
   * The key's English copy, read from code by every reader beneath any English
   * an editor stored (`src/lib/translations/AGENTS.md`). Nothing writes it into
   * the database.
   *
   * A `plural` key declares an object of CLDR forms instead of a string —
   * `{ "one": …, "other": … }`. English needs only those two; a category the
   * declaration omits is left absent, and `pluralize()` resolves `few` and
   * `many` to `other` at render.
   */
  default?: string | PluralDefault
}

export interface RichTextPropertySchema extends RenamedFrom {
  type: 'richText'
  description?: string
  /** The key's English, as Markdown: bold, italics, links and paragraphs. */
  default?: string
}

export type LeafPropertySchema = StringPropertySchema | RichTextPropertySchema

/**
 * A group is **either** a leaf group whose `properties` are `LeafPropertySchema`
 * entries, **or** a parent group whose `properties` are nested `GroupSchema`
 * values. Mixing the two at one level is not supported.
 *
 * `screenshot`, `preview`, `maxLength`, `plural` and `default` are extensions
 * the Payload admin builder reads, not JSON Schema keywords.
 */
export interface GroupSchema {
  type: 'object'
  description?: string
  properties?: Record<string, LeafPropertySchema | GroupSchema>
  /** Declared by the producers, and deliberately unread — see `stringsSchema`. */
  additionalProperties?: boolean
  /**
   * Names the server that reads this group and the widget surface that does
   * not. Declared by SahajAtlasWeb, which uses it to keep those keys out of its
   * own bundle and `select`; this server renders every declared group alike, so
   * it is unread here (sydevs/SahajAtlasWeb#583).
   */
  reader?: string
  screenshot?: string
  /**
   * Where the Live Preview panel points while this tab is open. Top-level
   * groups only — a sub-group renders as a collapsible, which mounts whether or
   * not it is open, so it cannot tell the panel anything.
   */
  preview?: PreviewTarget
}

export interface TranslationsSchema {
  type: 'object'
  properties?: Record<string, GroupSchema>
  additionalProperties?: boolean
}

export function isObjectNode(node: LeafPropertySchema | GroupSchema): node is GroupSchema {
  return node.type === 'object'
}

export interface TranslationLeaf {
  /** The declared dotted path: `common.chrome.back`, `navigation.home`. */
  path: string
  /** The Payload group the leaf sits in, `null` for a flat tab. */
  groupField: string | null
  /** The leaf group's JSON field, or for a richText key its own field. */
  fieldName: string
  /** The key inside the JSON field; `null` for a richText key. */
  innerKey: string | null
  plural: boolean
  /** The declared English: a string, a plural family, or Markdown for richText. */
  english?: string | PluralDefault
  description?: string
  maxLength?: number
  strict?: boolean
  renamedFrom?: string
}

function leaf(
  path: string,
  groupField: string | null,
  group: string,
  key: string,
  prop: LeafPropertySchema,
): TranslationLeaf {
  const richText = prop.type === 'richText'
  const string = prop.type === 'string' ? prop : null
  return {
    path,
    groupField,
    fieldName: richText ? `${group}_${key}` : group,
    innerKey: richText ? null : key,
    plural: string?.plural === true,
    ...(prop.default !== undefined ? { english: prop.default } : {}),
    ...(prop.description ? { description: prop.description } : {}),
    ...(typeof string?.maxLength === 'number' ? { maxLength: string.maxLength } : {}),
    ...(string?.strict === true ? { strict: true } : {}),
    ...(prop.renamedFrom ? { renamedFrom: prop.renamedFrom } : {}),
  }
}

/**
 * A key's declared dotted path, from the Payload group it sits in (`null` for
 * a flat tab), its leaf group and its own name: the key a review mark, the
 * reference and a preview's outline are all keyed by.
 */
export function leafPath(groupField: string | null, group: string, key: string): string {
  return groupField ? `${groupField}.${group}.${key}` : `${group}.${key}`
}

/**
 * The leaves of one schema, in declaration order. Mirrors the storage rules of
 * `buildTranslationTabs`: a tab with sub-groups wraps them in a group named
 * after the tab, a flat tab is one JSON field named after it.
 */
export function collectTranslationLeaves(
  schema: Pick<TranslationsSchema, 'properties'>,
): TranslationLeaf[] {
  const out: TranslationLeaf[] = []
  for (const [tab, node] of Object.entries(schema.properties ?? {})) {
    if (tab.trim().length === 0 || !isObjectNode(node)) continue
    const children = node.properties ?? {}
    const nested = Object.values(children).some(isObjectNode)

    if (!nested) {
      for (const [key, prop] of Object.entries(children)) {
        if (isObjectNode(prop)) continue
        out.push(leaf(leafPath(null, tab, key), null, tab, key, prop))
      }
      continue
    }

    for (const [sub, subNode] of Object.entries(children)) {
      if (!isObjectNode(subNode)) continue
      for (const [key, prop] of Object.entries(subNode.properties ?? {})) {
        if (isObjectNode(prop)) continue
        out.push(leaf(leafPath(tab, sub, key), tab, sub, key, prop))
      }
    }
  }
  return out
}

/** The top-level document fields a schema's values live in. */
export function translationFieldNames(leaves: TranslationLeaf[]): string[] {
  return [...new Set(leaves.map((l) => l.groupField ?? l.fieldName))]
}

export type Doc = Record<string, unknown>

/**
 * A stored group or JSON blob. Unlike `@/lib/utilities/isRecord`, an array is
 * not one: a group holding an array is malformed and reads as empty.
 */
export function isRecord(value: unknown): value is Doc {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The object a leaf's field sits in, or `null` when the document has none. */
function container(doc: Doc, l: TranslationLeaf): Doc | null {
  if (l.groupField === null) return doc
  const group = doc[l.groupField]
  return isRecord(group) ? group : null
}

/** The raw stored value of a string or richText leaf. */
function storedAt(doc: Doc | null | undefined, l: TranslationLeaf): unknown {
  const parent = doc ? container(doc, l) : null
  if (!parent) return undefined
  if (l.innerKey === null) return parent[l.fieldName]
  const blob = parent[l.fieldName]
  return isRecord(blob) ? blob[l.innerKey] : undefined
}

/** A string with visible text, the only value a reader is ever handed. */
export function isFilled(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

/** The storage keys of a leaf: one, or a plural family. */
export function storageKeys(l: TranslationLeaf): string[] {
  if (l.innerKey === null) return []
  return l.plural ? pluralStorageKeys(l.innerKey) : [l.innerKey]
}

/** A stored richText value that renders some text. */
export function hasRichText(value: unknown): boolean {
  return lexicalToPlainText(value).length > 0
}

/** A plural key's filled forms out of the blob holding its `<key>_<category>` pairs. */
export function formsIn(blob: unknown, innerKey: string): PluralDefault {
  const forms: PluralDefault = {}
  if (!isRecord(blob)) return forms
  for (const category of PLURAL_CATEGORIES) {
    const form = blob[pluralStorageKey(innerKey, category)]
    if (isFilled(form)) forms[category] = form
  }
  return forms
}

/**
 * Each plural form from the first layer holding it, so an editor who wrote
 * `one` alone keeps the machine's `few` and `many`.
 */
export function firstForms(layers: readonly unknown[]): PluralDefault {
  const forms: PluralDefault = {}
  for (const category of PLURAL_CATEGORIES) {
    const form = layers
      .map((layer) => (isRecord(layer) ? layer[category] : undefined))
      .find(isFilled)
    if (form !== undefined) forms[category] = form
  }
  return forms
}

/**
 * A leaf's value as stored in one locale's document — a string, a family of
 * filled plural forms, or a Lexical tree — or `undefined` when nothing is
 * filled. A blank is never a value.
 */
export function storedValue(doc: Doc | null | undefined, l: TranslationLeaf): unknown {
  if (l.innerKey === null) {
    const value = storedAt(doc, l)
    return hasRichText(value) ? value : undefined
  }
  if (!l.plural) {
    const value = storedAt(doc, l)
    return isFilled(value) ? value : undefined
  }
  const parent = doc ? container(doc, l) : null
  const forms = formsIn(parent?.[l.fieldName], l.innerKey)
  return Object.keys(forms).length > 0 ? forms : undefined
}

/**
 * One string for any value a leaf can hold, from code or from storage — a
 * plural family as `category=text` lines, richText as its Markdown subset — so
 * a stored Lexical tree and the Markdown it came from compare equal.
 */
export function canonicalText(
  l: Pick<TranslationLeaf, 'innerKey'>,
  value: unknown,
): string | undefined {
  if (value === undefined || value === null) return undefined
  if (l.innerKey === null) {
    const markdown = typeof value === 'string' ? value : lexicalToMarkdown(value)
    return isFilled(markdown) ? markdown : undefined
  }
  if (typeof value === 'string') return isFilled(value) ? value : undefined
  if (typeof value !== 'object') return undefined
  const forms = value as Partial<Record<PluralCategory, unknown>>
  const lines = PLURAL_CATEGORIES.filter((c) => isFilled(forms[c])).map((c) => `${c}=${forms[c]}`)
  return lines.length > 0 ? lines.join('\n') : undefined
}

/**
 * A short fingerprint of a canonical text (cyrb53). Not cryptographic: it
 * notices that copy changed, and it is synchronous and dependency-free so the
 * admin can compute the same value the server stores.
 */
export function textHash(text: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0')
}
