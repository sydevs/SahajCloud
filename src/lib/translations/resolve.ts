/**
 * What a reader of a translations global sees: each key from the first layer
 * that holds it — the locale's override, then its machine translation, then
 * English (the stored English override, else the schema's `default`).
 *
 * Pure: `./read.ts` loads the layers. The document it builds holds every
 * declared key and nothing else, in the shape storage keeps — so a stale key
 * left in storage by a schema change never reaches a reader.
 */

import type { MachineFile } from './machineFiles'

import { canonicalText, storedValue, type TranslationLeaf } from './catalog'
import { PLURAL_CATEGORIES, type PluralCategory } from './pluralCategories'
import { markdownToLexical } from './richText'

type Doc = Record<string, unknown>
type Forms = Partial<Record<PluralCategory, string>>

export interface TranslationLayers {
  /** The locale's own stored values, or `null` when none may be served. */
  override: Doc | null
  machine: MachineFile | undefined
  /** English's stored values, or `null` when none may be served. */
  englishOverride: Doc | null
  /**
   * Whether English fills what the layers above leave. Off for a `<head>`,
   * where an English sentence under a German URL is worse than none.
   */
  english: boolean
}

/**
 * One leaf's value for a reader: a string, a family of plural forms, or a
 * Lexical tree — or `undefined` when no layer holds it.
 */
export function resolveLeaf(l: TranslationLeaf, layers: TranslationLayers): unknown {
  const override = storedValue(layers.override, l)
  const machine = layers.machine?.strings[l.path]
  const english = layers.english
    ? [storedValue(layers.englishOverride, l), l.english]
    : [undefined, undefined]

  if (!l.plural) {
    const value = [override, machine, ...english].find((v) => v !== undefined)
    // Code holds richText as Markdown; a reader gets the tree the editor saves.
    return l.innerKey === null && typeof value === 'string' ? markdownToLexical(value) : value
  }

  // Form by form, so an editor who wrote `one` alone keeps the machine's
  // `few` and `many`, and a locale missing a form still reads one.
  const layered = [override, machine, ...english] as (Forms | string | undefined)[]
  const forms: Forms = {}
  for (const category of PLURAL_CATEGORIES) {
    for (const layer of layered) {
      const form = typeof layer === 'object' ? layer?.[category] : undefined
      if (form !== undefined) {
        forms[category] = form
        break
      }
    }
  }
  return Object.keys(forms).length > 0 ? forms : undefined
}

/**
 * The document a reader sees, every key of the fields `selects` keeps filled
 * from its layers. `selects` receives a field's path — `[group, field]`, or
 * `[field]` for a flat tab — and says whether the read asked for it.
 */
export function resolveDocument(
  leaves: TranslationLeaf[],
  layers: TranslationLayers,
  selects: (path: string[]) => boolean = () => true,
): Doc {
  const out: Doc = {}
  for (const l of leaves) {
    const path = l.groupField === null ? [l.fieldName] : [l.groupField, l.fieldName]
    if (!selects(path)) continue
    const parent = l.groupField === null ? out : ((out[l.groupField] ??= {}) as Doc)
    const value = resolveLeaf(l, layers)

    if (l.innerKey === null) {
      parent[l.fieldName] = value ?? null
      continue
    }
    const blob = (parent[l.fieldName] ??= {}) as Doc
    if (value === undefined) continue
    if (!l.plural) {
      blob[l.innerKey] = value
      continue
    }
    for (const [category, form] of Object.entries(value as Forms)) {
      blob[`${l.innerKey}_${category}`] = form
    }
  }
  return out
}

/**
 * Whether a REST `select` asks for a field. Payload's own rule: an object
 * with any `true` (or nested object) includes only what it names; one of
 * `false`s alone excludes what it names.
 */
export function selectIncludes(select: unknown, path: string[]): boolean {
  if (typeof select !== 'object' || select === null) return true
  const entries = Object.values(select as Doc)
  if (entries.length === 0) return true
  const including = entries.some((value) => value !== false)
  const [head, ...rest] = path
  const entry = (select as Doc)[head as string]
  if (entry === undefined) return !including
  if (entry === false) return false
  if (entry === true || rest.length === 0) return true
  return selectIncludes(entry, rest)
}

/** One leaf's English as a reader sees it: the stored override, else the schema's. */
export function englishText(l: TranslationLeaf, englishOverride: Doc | null): string | undefined {
  return canonicalText(l, storedValue(englishOverride, l) ?? l.english)
}
