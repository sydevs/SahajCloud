/**
 * Walks a `translationsSchema.json` and answers where each leaf key's value
 * lives on a loaded global.
 *
 * Shared by the WeMeditate App status report (which asks "is this key
 * populated for this locale?") and `clientEnglishFallback` (which asks "which
 * keys must I fill from English?"). Both need the same schema-to-data-path
 * mapping, and a second copy of it would drift the moment the field builder's
 * nesting rules change.
 */

import { pluralStorageKeys, type PluralCategory } from './pluralCategories'

/**
 * A plural key's declared English: one value per CLDR category.
 *
 * English needs only `one` and `other`. A category the declaration omits is
 * left absent rather than guessed at — `pluralize()` resolves `few` and `many`
 * to `other` at render.
 */
export type PluralDefault = Partial<Record<PluralCategory, string>>

export type LeafProp = {
  type: 'string' | 'richText'
  plural?: boolean
  /**
   * The key's English copy, declared beside it. See
   * {@link LeafLookup.englishDefault}. A `plural` key declares a
   * {@link PluralDefault} instead of a string.
   */
  default?: string | PluralDefault
  /**
   * The key this one used to be called, as a dotted schema path.
   *
   * A rename is otherwise a removal and an addition: the sweep takes the old
   * key's translations away and the new key fills from English in every
   * locale. Declaring the old name carries them across instead, which is what
   * the hand-written copy-translations migrations used to do one key at a time.
   */
  renamedFrom?: string
}

export type SchemaNode = {
  type: 'object'
  description?: string
  properties?: Record<string, LeafProp | SchemaNode>
}

/**
 * Per-leaf-key descriptor for looking up the live value on a loaded global.
 *
 * For nested tabs (sub-groups wrapped in a Payload group), `groupField` is the
 * group name (e.g. `onboarding`) and `fieldName` is the sub-slug (e.g.
 * `welcome`). String keys live at `data[groupField][fieldName][key]`. RichText
 * keys live at `data[groupField][fieldName_key]`.
 *
 * For simple tabs (no sub-groups), `groupField` is null. String keys live at
 * `data[fieldName][key]`. RichText keys live at `data[fieldName_key]`.
 */
export interface LeafLookup {
  groupField: string | null
  fieldName: string
  innerKey: string | null
  /**
   * The English copy the schema declares for this key, where it declares one.
   *
   * A declared default is what reaches a database without a per-key migration
   * (`src/lib/translations/englishDefaults.ts`). A plural key declares one
   * value per CLDR category, so each expanded storage key carries its own —
   * and a category the declaration omits carries none.
   */
  englishDefault?: string
  /**
   * The key this one replaces, as a dotted schema path, where it declares one.
   *
   * A plural key's family renames per category, so each expanded storage key
   * names the matching old category rather than the bare old key.
   */
  renamedFrom?: string
}

export interface CollectOptions {
  /**
   * Expand a `plural: true` key into its CLDR storage family.
   *
   * Off for the status report, which asks about one declared key. On for the
   * English merge, which fills the keys that are actually stored.
   */
  expandPlurals?: boolean
}

export function isObjectNode(node: LeafProp | SchemaNode): node is SchemaNode {
  return node.type === 'object'
}

/** A plural key's per-category declaration, or null for anything else. */
export function pluralDefault(prop: LeafProp): PluralDefault | null {
  if (prop.plural !== true) return null
  const declared = prop.default
  return declared !== undefined && typeof declared !== 'string' ? declared : null
}

function stringLookups(
  groupField: string | null,
  fieldName: string,
  key: string,
  prop: LeafProp,
  expandPlurals: boolean,
): LeafLookup[] {
  if (prop.plural === true) {
    // Unexpanded, the family collapses to the declared name, which names no
    // single CLDR category — so it carries neither a value nor a renamed
    // category, and the caller asking this way wants the one declared key.
    if (!expandPlurals) {
      return [
        {
          groupField,
          fieldName,
          innerKey: key,
          ...(prop.renamedFrom !== undefined ? { renamedFrom: prop.renamedFrom } : {}),
        },
      ]
    }

    const declared = pluralDefault(prop)
    return pluralStorageKeys(key).map((innerKey) => {
      const category = innerKey.slice(key.length + 1) as PluralCategory
      const englishDefault = declared?.[category]
      return {
        groupField,
        fieldName,
        innerKey,
        ...(typeof englishDefault === 'string' ? { englishDefault } : {}),
        ...(prop.renamedFrom !== undefined
          ? { renamedFrom: `${prop.renamedFrom}_${category}` }
          : {}),
      }
    })
  }

  const englishDefault = typeof prop.default === 'string' ? prop.default : undefined
  return [
    {
      groupField,
      fieldName,
      innerKey: key,
      ...(englishDefault !== undefined ? { englishDefault } : {}),
      ...(prop.renamedFrom !== undefined ? { renamedFrom: prop.renamedFrom } : {}),
    },
  ]
}

export function collectLeafLookups(
  tabSlug: string,
  tabNode: SchemaNode,
  { expandPlurals = false }: CollectOptions = {},
): LeafLookup[] {
  const out: LeafLookup[] = []
  const topLevelProps = tabNode.properties ?? {}
  const hasSubgroups = Object.values(topLevelProps).some(isObjectNode)

  if (!hasSubgroups) {
    // Simple tab: one JSON field named tabSlug containing all string keys.
    for (const [key, child] of Object.entries(topLevelProps)) {
      if (isObjectNode(child)) continue
      if (child.type === 'string') {
        out.push(...stringLookups(null, tabSlug, key, child, expandPlurals))
      } else if (child.type === 'richText') {
        out.push({ groupField: null, fieldName: `${tabSlug}_${key}`, innerKey: null })
      }
    }
    return out
  }

  // Nested tab: each sub-group is a field under a Payload group named tabSlug.
  // API path: data[tabSlug][subSlug][key]
  for (const [subSlug, subSchema] of Object.entries(topLevelProps)) {
    if (!isObjectNode(subSchema)) continue
    for (const [key, child] of Object.entries(subSchema.properties ?? {})) {
      if (isObjectNode(child)) continue
      if (child.type === 'string') {
        out.push(...stringLookups(tabSlug, subSlug, key, child, expandPlurals))
      } else if (child.type === 'richText') {
        out.push({ groupField: tabSlug, fieldName: `${subSlug}_${key}`, innerKey: null })
      }
    }
  }
  return out
}

/** Flatten a Lexical richText value (or a plain string) to its text content. */
export function extractPlainText(node: unknown): string {
  if (!node) return ''
  if (typeof node === 'string') return node
  if (Array.isArray(node)) return node.map(extractPlainText).join('')
  if (typeof node === 'object') {
    const obj = node as Record<string, unknown>
    if (typeof obj.text === 'string') return obj.text
    if (Array.isArray(obj.children)) return extractPlainText(obj.children)
    if (obj.root) return extractPlainText(obj.root)
  }
  return ''
}
