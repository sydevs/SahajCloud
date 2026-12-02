import type { FieldHook, FieldHookArgs, UploadField, UploadFieldSingleValidation } from 'payload'

import { ValidationError } from 'payload'
import { describe, expect, it } from 'vitest'

import { mediaField } from '@/fields/mediaField'

/**
 * The validator's own options. No case here reaches a read: the composed
 * `upload` tail answers from `req.t`, or carries no filter to query with.
 */
function validateOptions(overrides: Record<string, unknown> = {}) {
  return {
    previousValue: undefined,
    req: {
      t: (key: string) => key,
      // `upload` reads the id type off the collection before it reads anything.
      payload: { collections: {}, db: { defaultIDType: 'number' } },
    },
    ...overrides,
  } as unknown as Parameters<UploadFieldSingleValidation>[1]
}

/** `UploadField['validate']` is a union over `hasMany`; every field here is single. */
const validatorOf = (field: UploadField) => field.validate as UploadFieldSingleValidation

const hookOf = (field: UploadField) => field.hooks?.beforeValidate?.[0] as FieldHook

/**
 * The hook's own args, with the one read the composed `upload` tail makes
 * stubbed. `payloadDataLoader.find` is what Payload's `validateFilterOptions`
 * calls to resolve `filterOptions`, so `matches` decides whether the id the
 * save names carries the tag.
 */
function hookArgs(
  overrides: { matches?: boolean; path?: string[] } & Partial<FieldHookArgs> = {},
): FieldHookArgs {
  const { matches = true, path = ['thumbnail'], ...rest } = overrides
  return {
    collection: { slug: 'meditations' },
    path,
    previousValue: undefined,
    req: {
      t: (key: string) => key,
      // `upload` reads the id type off the collection before it reads anything.
      payload: { collections: {}, db: { defaultIDType: 'number' } },
      payloadDataLoader: {
        find: async () => ({ docs: matches ? [{ id: 4 }] : [] }),
      },
    },
    ...rest,
  } as unknown as FieldHookArgs
}

describe('mediaField', () => {
  it('supplies no validate and no hook when it carries no rule of its own', () => {
    // Payload installs its own `upload` validator only for a field declaring
    // none, and that validator is what applies `filterOptions` on save.
    expect(mediaField({ name: 'artwork' }).validate).toBeUndefined()
    expect(mediaField({ name: 'artwork' }).filterOptions).toBeUndefined()
    expect(mediaField({ name: 'artwork' }).hooks).toBeUndefined()
  })

  it('narrows the picker to the named tag', async () => {
    const field = mediaField({ name: 'thumbnail', tagName: 'meditation' })
    const filterOptions = field.filterOptions as () => Promise<unknown>

    await expect(filterOptions()).resolves.toEqual({ tags: { in: ['meditation'] } })
  })

  describe('required', () => {
    it('refuses an empty value where the caller declared the field required', async () => {
      const field = mediaField({ name: 'thumbnail', tagName: 'meditation', required: true })

      await expect(validatorOf(field)(null, validateOptions())).resolves.toBe('validation:required')
    })

    it('accepts an empty value where the caller did not', async () => {
      const field = mediaField({ name: 'thumbnail', tagName: 'meditation' })

      await expect(validatorOf(field)(null, validateOptions())).resolves.toBe(true)
    })
  })

  describe('description', () => {
    it('stays absent where the field refuses nothing', () => {
      expect(mediaField({ name: 'artwork' }).admin?.description).toBeUndefined()
    })

    it('names the tag it demands', () => {
      const field = mediaField({ name: 'thumbnail', tagName: 'meditation', required: true })

      expect(field.admin?.description).toBe('Choose an image tagged “meditation”.')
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

  it('leaves the tag to the hook, so the validator refuses nothing for it', async () => {
    // Two copies of one rule could disagree, and the validator's copy would
    // never be reached: the hook has already run by the time it does.
    const field = mediaField({ name: 'thumbnail', tagName: 'meditation', required: true })

    await expect(validatorOf(field)(4, validateOptions())).resolves.toBe(true)
  })

  /**
   * The gate a false `admin.condition` cannot skip. Payload runs a field's
   * `beforeValidate` hooks whatever the condition says, and skips its validator
   * — which is every create of a field behind `!!id` (#1329).
   */
  describe('tag enforcement', () => {
    const field = mediaField({ name: 'thumbnail', tagName: 'meditation' })

    it('refuses an image the tag filter does not match', async () => {
      await expect(hookOf(field)(hookArgs({ matches: false, value: 9 }))).rejects.toThrow(
        ValidationError,
      )
    })

    it('names the field it refused', async () => {
      const refused = hookOf(field)(hookArgs({ matches: false, path: ['thumbnail'], value: 9 }))

      await expect(refused).rejects.toMatchObject({
        data: { errors: [expect.objectContaining({ path: 'thumbnail' })] },
      })
    })

    it('accepts an image carrying the tag', async () => {
      await expect(hookOf(field)(hookArgs({ value: 4 }))).resolves.toBeUndefined()
    })

    it('accepts an unchanged value without re-judging it', async () => {
      // A stored id re-tagged or trashed since is not this save's to refuse
      // (`relationUnchanged`), so no read happens at all.
      const args = hookArgs({ matches: false, previousValue: { id: 4 }, value: 4 })

      await expect(hookOf(field)(args)).resolves.toBeUndefined()
    })

    it('leaves an absent value to `required`', async () => {
      // The create screen's first save names no thumbnail, and whether that is
      // allowed is the caller's `required` under the caller's condition.
      await expect(hookOf(field)(hookArgs({ matches: false }))).resolves.toBeUndefined()
      await expect(
        hookOf(field)(hookArgs({ matches: false, value: null })),
      ).resolves.toBeUndefined()
    })
  })
})
