/**
 * What `translatableFieldsPlugin` leaves on the pair it generates. The markers
 * are read outside the plugin — a submission's Proposed Changes tells the rows
 * from their reader by them — so nothing else says which field is which.
 */
import type { CollectionConfig, Config, Field } from 'payload'

import { describe, expect, it } from 'vitest'

import {
  isTranslationReader,
  translatable,
  translatableFieldsPlugin,
  translationRowsOf,
} from '@/plugins/translatableFields'

const condition = () => true

const generated = (): Field[] => {
  const collection = {
    slug: 'events',
    fields: [
      { name: 'languages', type: 'select', hasMany: true, options: ['en'] },
      { name: 'room', type: 'text', label: 'Room', admin: { condition }, custom: translatable() },
    ],
  } as unknown as CollectionConfig
  const built = translatableFieldsPlugin({ collections: [collection] } as Config) as Config
  return built.collections![0]!.fields
}

const named = (fields: Field[], name: string) =>
  fields.find((field) => 'name' in field && field.name === name)!

describe('the generated pair', () => {
  it('marks the rows with the name they translate, and the reader as a reader', () => {
    const fields = generated()
    expect(translationRowsOf(named(fields, 'roomTranslations'))).toBe('room')
    expect(isTranslationReader(named(fields, 'room'))).toBe(true)
    expect(isTranslationReader(named(fields, 'roomTranslations'))).toBe(false)
  })

  it('carries the declared condition on both, so a reader of either judges it', () => {
    const fields = generated()
    expect(named(fields, 'roomTranslations').admin?.condition).toBe(condition)
    expect(named(fields, 'room').admin?.condition).toBe(condition)
  })
})
