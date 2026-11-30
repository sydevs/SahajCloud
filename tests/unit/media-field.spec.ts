import type { UploadField, UploadFieldSingleValidation } from 'payload'

import { describe, expect, it } from 'vitest'

import { mediaField } from '@/fields/mediaField'

/**
 * The validator's own options. No case here reaches a read: the composed
 * `upload` tail answers from `req.t`, or runs out of filter before it queries.
 */
function validateOptions(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    operation: 'update',
    previousValue: undefined,
    req: { t: (key: string) => key },
    ...overrides,
  } as unknown as Parameters<UploadFieldSingleValidation>[1]
}

/** `UploadField['validate']` is a union over `hasMany`; every field here is single. */
const validatorOf = (field: UploadField) => field.validate as UploadFieldSingleValidation

describe('mediaField', () => {
  it('supplies no validate when it carries no rule of its own', () => {
    // Payload installs its own `upload` validator only for a field declaring
    // none, and that validator is what applies `filterOptions` on save.
    expect(mediaField({ name: 'artwork' }).validate).toBeUndefined()
    expect(mediaField({ name: 'artwork' }).filterOptions).toBeUndefined()
  })

  it('narrows the picker to the named tag', async () => {
    const field = mediaField({ name: 'thumbnail', tagName: 'meditation' })
    const filterOptions = field.filterOptions as () => Promise<unknown>

    await expect(filterOptions()).resolves.toEqual({ tags: { in: ['meditation'] } })
  })

  describe('requiredOnUpdate', () => {
    const field = mediaField({ name: 'thumbnail', tagName: 'meditation', requiredOnUpdate: true })

    it('refuses an empty value once the document exists', async () => {
      await expect(validatorOf(field)(null, validateOptions())).resolves.toBe('validation:required')
    })

    it('refuses an empty value on an update that carries no id', async () => {
      await expect(validatorOf(field)(undefined, validateOptions({ id: undefined }))).resolves.toBe(
        'validation:required',
      )
    })

    it('accepts an empty value on create', async () => {
      const optional = mediaField({ name: 'thumbnail', requiredOnUpdate: true })

      await expect(
        validatorOf(optional)(null, validateOptions({ id: undefined, operation: 'create' })),
      ).resolves.toBe(true)
    })
  })

  describe('description', () => {
    it('stays absent where the field refuses nothing', () => {
      expect(mediaField({ name: 'artwork' }).admin?.description).toBeUndefined()
    })

    it('names every refusal the field enforces', () => {
      const field = mediaField({ name: 'thumbnail', tagName: 'meditation', requiredOnUpdate: true })

      expect(field.admin?.description).toBe(
        'Choose an image tagged “meditation”. Required once this document exists.',
      )
    })

    it('yields to the one a caller writes', () => {
      // `Lectures.thumbnail` carries its own, about the API fallback.
      const field = mediaField({
        name: 'thumbnail',
        tagName: 'meditation',
        admin: { description: 'Optional override.' },
      })

      expect(field.admin?.description).toBe('Optional override.')
    })
  })

  it('accepts an unchanged value, in either shape, without re-judging it', async () => {
    const field = mediaField({ name: 'thumbnail', tagName: 'meditation' })

    await expect(validatorOf(field)(4, validateOptions({ previousValue: 4 }))).resolves.toBe(true)
    await expect(
      validatorOf(field)(4, validateOptions({ previousValue: { id: 4 } })),
    ).resolves.toBe(true)
  })
})
