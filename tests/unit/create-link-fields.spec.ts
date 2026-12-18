import type { CollectionConfig, Field } from 'payload'

import { parse } from 'qs-esm'
import { describe, expect, it } from 'vitest'

import { pageParentField } from '@/collections/Pages/parentField'
import { Regions } from '@/collections/Regions/Regions'
import { UserChoices } from '@/collections/UserChoices/UserChoices'
import { importCollection } from '@/plugins/eventImport/importCollection'

type Defaulted = { defaultValue?: unknown }
type Run = (args: { req: { payloadAPI: 'local'; query: unknown } }) => unknown

const find = (fields: Field[], name: string): Defaulted => {
  for (const field of fields) {
    if ('name' in field && field.name === name) return field as Defaulted
    const nested =
      'fields' in field ? field.fields : 'tabs' in field ? field.tabs.flatMap((t) => t.fields) : []
    if (nested.length) {
      try {
        return find(nested, name)
      } catch {
        // not under this branch
      }
    }
  }
  throw new Error(`no field ${name}`)
}

const read = (field: Defaulted, search: string) =>
  (field.defaultValue as Run)({ req: { payloadAPI: 'local', query: parse(search) } })
const inCollection = (config: CollectionConfig, name: string) => find(config.fields, name)

describe('fields that read their create link', () => {
  const level = inCollection(Regions, 'level')
  const regionParent = inCollection(Regions, 'parent')

  it('fills Regions type and parent', () => {
    expect(read(level, 'level=venue')).toBe('venue')
    expect(read(level, '')).toBe('country')
    expect(read(regionParent, 'parent=7&level=venue')).toBe(7)
  })

  it('leaves a Region parent empty for a Country, or for no level', () => {
    expect(read(regionParent, 'parent=7&level=country')).toBeUndefined()
    expect(read(regionParent, 'parent=7')).toBeUndefined()
  })

  it('fills the parent of a page and of a user choice', () => {
    expect(read(pageParentField, 'parent=9')).toBe(9)
    expect(read(inCollection(UserChoices, 'parent'), 'parent=9')).toBe(9)
  })

  it("fills an import's target region", () => {
    expect(read(inCollection(importCollection, 'targetRegion'), 'targetRegion=3')).toBe(3)
  })

  it.each(['parent[]=1', 'parent=1&parent=2', 'parent[a]=1'])('ignores %s', (search) => {
    expect(read(pageParentField, search)).toBeUndefined()
    expect(read(regionParent, `${search}&level=venue`)).toBeUndefined()
  })
})
