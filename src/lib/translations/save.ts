/**
 * What a save of a translations global stores: what an editor typed that
 * differs from what code already supplies, and the review marks of the keys
 * the schema declares. The database holds deltas, so a value equal to its
 * machine translation (or, in English, to the schema's `default`) is dropped,
 * as is a blank and a key the schema no longer declares.
 */

import type { GlobalBeforeChangeHook, GlobalConfig } from 'payload'

import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'

import { machineFileFor } from './availableLocales'
import {
  canonicalText,
  hasRichText,
  isFilled,
  isRecord,
  type Doc,
  type TranslationLeaf,
} from './catalog'
import { isEnglish, type MachineFile } from './machineFiles'
import { pluralStorageKeys } from './pluralCategories'
import { leavesOfConfig } from './read'
import { isReviewMarks, marksOf, REVIEW_FIELD, type ReviewMarks } from './review'

/**
 * What code supplies for a key in a locale, which a stored value equal to it
 * duplicates: the machine translation, or in English the schema's `default`.
 * `undefined` for a regional English, whose reader falls back to English's
 * override first, so no value of its own is redundant.
 */
export function codeValueFor(
  l: TranslationLeaf,
  locale: string,
  machine: MachineFile | undefined,
): unknown {
  if (locale === DEFAULT_LOCALE) return l.english
  if (isEnglish(locale)) return undefined
  return machine?.strings[l.path]
}

/**
 * `data` with only its deltas: each declared value kept only where it is
 * filled and differs from `codeValue`, and every undeclared key left out of
 * the JSON fields it sits in. Returns a copy; `data` is untouched.
 */
export function onlyDeltas(
  leaves: TranslationLeaf[],
  data: Doc,
  codeValue: (l: TranslationLeaf) => unknown,
): Doc {
  const out: Doc = { ...data }
  const groups = new Map<string, Doc>()
  const blobs = new Map<Doc, Map<string, Doc>>()

  const parentOf = (l: TranslationLeaf): Doc | null => {
    if (l.groupField === null) return out
    let group = groups.get(l.groupField)
    if (!group) {
      const stored = out[l.groupField]
      if (!isRecord(stored)) return null
      group = { ...stored }
      groups.set(l.groupField, group)
      out[l.groupField] = group
    }
    return group
  }

  for (const l of leaves) {
    const parent = parentOf(l)
    if (!parent || !Object.hasOwn(parent, l.fieldName)) continue
    const code = codeValue(l)

    if (l.innerKey === null) {
      const value = parent[l.fieldName]
      const same = code !== undefined && canonicalText(l, value) === canonicalText(l, code)
      if (!hasRichText(value) || same) parent[l.fieldName] = null
      continue
    }

    const old = parent[l.fieldName]
    let fields = blobs.get(parent)
    if (!fields) blobs.set(parent, (fields = new Map()))
    let blob = fields.get(l.fieldName)
    if (!blob) fields.set(l.fieldName, (blob = {}))
    if (!isRecord(old)) continue

    for (const key of l.plural ? pluralStorageKeys(l.innerKey) : [l.innerKey]) {
      const value = old[key]
      if (!isFilled(value)) continue
      const codeForm = l.plural
        ? (code as Record<string, string> | undefined)?.[key.slice(l.innerKey.length + 1)]
        : code
      if (value !== codeForm) blob[key] = value
    }
  }

  for (const [parent, fields] of blobs) {
    for (const [fieldName, blob] of fields) parent[fieldName] = blob
  }
  return out
}

/**
 * The marks a save keeps: those it carries, or else those stored, for every
 * declared key. A mark is a person's claim, so only the admin writes one: it
 * marks what its editor types, unmarks what they clear or untick, and sends
 * the lot. A write from anywhere else moves none, so text it changes reads as
 * due another look, or as never reviewed.
 */
export function keptReviewMarks(leaves: TranslationLeaf[], marks: ReviewMarks): ReviewMarks {
  const out: ReviewMarks = {}
  for (const l of leaves) if (marks[l.path]) out[l.path] = marks[l.path]
  return out
}

/** Every translations global's `beforeChange`. */
export const storeTranslationDeltas: GlobalBeforeChangeHook = async ({
  data,
  global,
  originalDoc,
  req,
}) => {
  const locale = req.locale
  if (!isRecord(data) || typeof locale !== 'string' || !isValidLocale(locale)) return data
  const leaves = leavesOfConfig(global as GlobalConfig)
  const machine = machineFileFor(global.slug, locale)
  const code = (l: TranslationLeaf) => codeValueFor(l, locale, machine)
  const next = onlyDeltas(leaves, data, code)
  if (isEnglish(locale)) return next

  const sent = data[REVIEW_FIELD]
  next[REVIEW_FIELD] = keptReviewMarks(leaves, isReviewMarks(sent) ? sent : marksOf(originalDoc))
  return next
}
