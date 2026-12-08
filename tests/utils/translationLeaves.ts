/**
 * A small translations schema and its leaves, for the specs of the pure
 * translations modules. Built through `collectTranslationLeaves`, the reader
 * production uses, so a fixture cannot drift from a real leaf's shape.
 */

import {
  collectTranslationLeaves,
  type CatalogSchema,
  type TranslationLeaf,
} from '@/lib/translations/catalog'
import type { MachineFile } from '@/lib/translations/machineFiles'

export const FIXTURE_SCHEMA: CatalogSchema = {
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
