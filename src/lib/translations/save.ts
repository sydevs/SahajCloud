/**
 * What a save of a translations global stores: what an editor typed that
 * differs from what code already supplies, and a review mark for every key
 * whose text they changed. The database holds deltas, so a value equal to its
 * machine translation (or, in English, to the schema's `default`) is dropped,
 * as is a blank and a key the schema no longer declares.
 */

import type { GlobalBeforeChangeHook, GlobalConfig } from 'payload'

import { DEFAULT_LOCALE, isValidLocale } from '@/lib/locales'

import {
  canonicalText,
  hasRichText,
  holdsField,
  isFilled,
  storageKeys,
  storedValue,
  type TranslationLeaf,
} from './catalog'
import { isEnglish, type MachineFile } from './machineFiles'
import { machineFileFor } from './machineText'
import { leavesOfConfig, translationLayers } from './read'
import { englishText } from './resolve'
import { isReviewMarks, readerText, REVIEW_FIELD, reviewMark, type ReviewMarks } from './review'

type Doc = Record<string, unknown>

function isRecord(value: unknown): value is Doc {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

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

    for (const key of storageKeys(l)) {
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
 * The marks after a save: a key whose stored text changed is marked reviewed
 * against the English it was written beside, and loses its mark when its
 * override is cleared and the machine text shows again. A mark the admin
 * wrote ("Mark reviewed") passes through, and so does one whose key a reader
 * still sees the same text for — an override equal to the machine text, once
 * pruned, was reviewed text all the same. A field `next` leaves out keeps its
 * stored value, so a partial write moves no mark outside it. Marks for
 * undeclared keys go.
 */
export function nextReviewMarks(
  leaves: TranslationLeaf[],
  {
    previous,
    next,
    marks,
    code,
    english,
  }: {
    previous: Doc | null
    next: Doc
    marks: ReviewMarks
    code: (l: TranslationLeaf) => unknown
    english: (l: TranslationLeaf) => string | undefined
  },
): ReviewMarks {
  const out: ReviewMarks = {}
  for (const l of leaves) {
    const mark = marks[l.path]
    const stored = holdsField(next, l) ? storedValue(next, l) : storedValue(previous, l)
    const before = canonicalText(l, storedValue(previous, l))
    const after = canonicalText(l, stored)
    if (before === after) {
      if (mark) out[l.path] = mark
      continue
    }
    const text = readerText(l, stored, code(l))
    if (mark && text === readerText(l, storedValue(previous, l), code(l))) {
      out[l.path] = mark
      continue
    }
    if (after === undefined) continue
    const source = english(l)
    if (source !== undefined && text !== undefined) out[l.path] = reviewMark(source, text)
  }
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
  const machine = isEnglish(locale) ? undefined : machineFileFor(global.slug, locale)
  const code = (l: TranslationLeaf) => codeValueFor(l, locale, machine)
  const next = onlyDeltas(leaves, data, code)
  if (isEnglish(locale)) return next

  const { englishOverride } = await translationLayers(
    { payload: req.payload, req },
    global.slug,
    locale,
  )
  const marks = isReviewMarks(data[REVIEW_FIELD])
    ? data[REVIEW_FIELD]
    : isReviewMarks(originalDoc?.[REVIEW_FIELD])
      ? (originalDoc[REVIEW_FIELD] as ReviewMarks)
      : {}
  next[REVIEW_FIELD] = nextReviewMarks(leaves, {
    previous: isRecord(originalDoc) ? originalDoc : null,
    next,
    marks,
    code,
    english: (l) => englishText(l, englishOverride),
  })
  return next
}
