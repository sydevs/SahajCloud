/**
 * A small translations schema and its leaves, for the specs of the pure
 * translations modules. Built through `collectTranslationLeaves`, the reader
 * production uses, so a fixture cannot drift from a real leaf's shape.
 */

import {
  collectTranslationLeaves,
  type TranslationsSchema,
  type TranslationLeaf,
} from '@/lib/translations/catalog'
import type { MachineFile } from '@/lib/translations/machineFiles'

export const FIXTURE_SCHEMA: TranslationsSchema = {
  type: 'object',
  properties: {
    common: {
      type: 'object',
      properties: {
        chrome: {
          type: 'object',
          properties: {
            back: { type: 'string', default: 'Back' },
            items: {
              type: 'string',
              plural: true,
              default: { one: '%{count} item', other: '%{count} items' },
            },
            intro: { type: 'richText', default: 'Hello **world**' },
          },
        },
      },
    },
    flat: {
      type: 'object',
      properties: { title: { type: 'string', default: 'Title' } },
    },
  },
}

export const LEAVES: TranslationLeaf[] = collectTranslationLeaves(FIXTURE_SCHEMA)

export function leafAt(path: string): TranslationLeaf {
  const found = LEAVES.find((l) => l.path === path)
  if (!found) throw new Error(`no fixture leaf at ${path}`)
  return found
}

/** A leaf of its own, for the cases that need a particular `default` or limit. */
export function leafWith(prop: Record<string, unknown>): TranslationLeaf {
  const [only] = collectTranslationLeaves({
    properties: { t: { type: 'object', properties: { k: prop as never } } },
  })
  return only!
}

export function machineFile(strings: MachineFile['strings']): MachineFile {
  return { strings, sources: {} }
}

type Doc = Record<string, unknown>

export type StringLeaf = TranslationLeaf & { english: string }

/**
 * Two plain string keys of one JSON field, with English and no limit, each
 * passing `accept` — the smallest pair a spec can write one and read the other
 * beside it.
 */
export function siblingStringKeys(
  schema: TranslationsSchema,
  accept: (l: StringLeaf) => boolean = () => true,
): [StringLeaf, StringLeaf] {
  const usable = collectTranslationLeaves(schema).filter(
    (l): l is StringLeaf =>
      l.innerKey !== null &&
      !l.plural &&
      typeof l.english === 'string' &&
      l.maxLength === undefined &&
      accept(l as StringLeaf),
  )
  for (const first of usable) {
    const second = usable.find(
      (l) => l !== first && l.groupField === first.groupField && l.fieldName === first.fieldName,
    )
    if (second) return [first, second]
  }
  throw new Error('no two sibling string keys in the schema')
}

/** The write data storing `value` at a string leaf. */
export function dataFor(l: TranslationLeaf, value: string): Doc {
  const blob = { [l.fieldName]: { [l.innerKey as string]: value } }
  return l.groupField ? { [l.groupField]: blob } : blob
}

/** A string leaf's value in a read document. */
export function valueIn(doc: Doc, l: TranslationLeaf): unknown {
  const parent = (l.groupField ? doc[l.groupField] : doc) as Doc | undefined
  return (parent?.[l.fieldName] as Doc | undefined)?.[l.innerKey as string]
}
