import type { UploadField, UploadFieldSingleValidation } from 'payload'

import { describe, expect, it } from 'vitest'

import { mediaField } from '@/fields/mediaField'

/**
 * The validator's own options, minus everything the composed `upload` tail
 * needs — every case here returns before that tail runs.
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

/** `UploadField['validate']` is a union over `hasMany`; this field is single. */
function validatorOf(field: UploadField): UploadFieldSingleValidation {
  const validate = field.validate as UploadFieldSingleValidation | undefined
  if (!validate) throw new Error('the field supplies no validate')
  return validate
}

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

    await expect(filterOptions()).resolves.toEqual({ tags: { contains: 'meditation' } })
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
      // The create screen's first save is the audio upload alone. Reaching the
      // composed tail here would need a booted Payload, so `upload`'s own
      // `required` check is covered in the integration lane instead.
      const optional = mediaField({ name: 'thumbnail', requiredOnUpdate: true })

      await expect(
        validatorOf(optional)(null, validateOptions({ id: undefined, operation: 'create' })),
      ).resolves.toBe(true)
    })
  })

  it('accepts an unchanged value without re-judging it', async () => {
    // `validateFilterOptions`' own read passes no `trash: true`, so a stored
    // image that was trashed or re-tagged would otherwise make the document
    // unsaveable. Reaching the composed tail would need a booted Payload.
    const field = mediaField({ name: 'thumbnail', tagName: 'meditation' })

    await expect(validatorOf(field)(4, validateOptions({ previousValue: 4 }))).resolves.toBe(true)
    await expect(
      validatorOf(field)(4, validateOptions({ previousValue: { id: 4 } })),
    ).resolves.toBe(true)
  })
})
