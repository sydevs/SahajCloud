import type { FieldHook, FieldHookArgs } from 'payload'

import { describe, expect, it } from 'vitest'

import { slugField } from '../../src/fields/slugField'

/**
 * The NFC compose every `slugField` collection runs on a posted slug (#1330).
 * An admin save posts the stored slug back, so a composed one must come out
 * byte for byte as it went in — otherwise the save moves a URL.
 */
describe('slugField: composing a posted slug', () => {
  const compose = async (data: Record<string, unknown>) => {
    const [checkbox] = slugField().fields
    if (checkbox.type !== 'checkbox') throw new Error('slugField no longer leads with its checkbox')
    const hooks = (checkbox.hooks?.beforeValidate ?? []) as FieldHook[]
    for (const hook of hooks) await hook({ data } as unknown as FieldHookArgs)
    return data
  }

  it('leaves a composed slug byte for byte as posted', async () => {
    const slug = 'universit\u00e4t-trier'
    expect((await compose({ slug })).slug).toBe(slug)
  })

  it('adds no slug to a write that does not post one', async () => {
    expect(await compose({ title: 'Renamed' })).toEqual({ title: 'Renamed' })
  })

  it('composes a decomposed slug', async () => {
    expect((await compose({ slug: 'ku\u0308che' })).slug).toBe('k\u00fcche')
  })
})
