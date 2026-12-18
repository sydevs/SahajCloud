import type { Field } from 'payload'

import { flattenTopLevelFields } from 'payload/shared'
import { parse } from 'qs-esm'
import { describe, expect, it } from 'vitest'

import { pageParentField } from '@/collections/Pages/parentField'
import { Regions } from '@/collections/Regions/Regions'
import { UserChoices } from '@/collections/UserChoices/UserChoices'
import { importCollection } from '@/plugins/eventImport/importCollection'

type Seeded = { defaultValue: (args: { req: { payloadAPI: 'local'; query: unknown } }) => unknown }

const fieldOf = (fields: Field[], name: string) => {
  const field = flattenTopLevelFields(fields).find((candidate) => candidate.name === name)
  if (!field) throw new Error(`no field ${name}`)
  return field as unknown as Seeded
}

/** The default a form opened on `/create?<search>` starts the field with, the query parsed as Payload's admin does. */
const read = (field: Seeded, search: string) =>
  field.defaultValue({ req: { payloadAPI: 'local', query: parse(search) } })

const pageParent = pageParentField as unknown as Seeded

describe('fields that read their create-page query parameters', () => {
  const level = fieldOf(Regions.fields, 'level')
  const regionParent = fieldOf(Regions.fields, 'parent')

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
    expect(read(pageParent, 'parent=9')).toBe(9)
    expect(read(fieldOf(UserChoices.fields, 'parent'), 'parent=9')).toBe(9)
  })

  it("fills an import's target region", () => {
    expect(read(fieldOf(importCollection.fields, 'targetRegion'), 'targetRegion=3')).toBe(3)
  })

  it.each(['parent[]=1', 'parent=1&parent=2'])('ignores %s', (search) => {
    expect(read(pageParent, search)).toBeUndefined()
    expect(read(regionParent, `${search}&level=venue`)).toBeUndefined()
  })
})
