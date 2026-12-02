import type { FieldHook, FieldHookArgs } from 'payload'

import { describe, expect, it } from 'vitest'

import { slugField } from '../../src/fields/slugField'

/**
 * The NFC compose every `slugField` collection runs on a posted slug (#1330).
 * Stored slugs are composed in all five, so an admin save that posts the slug
 * back unchanged must store the same bytes — otherwise it moves a URL.
 */
describe('slugField: composing a posted slug', () => {
  const compose = (data: Record<string, unknown>) => {
    const [checkbox] = slugField().fields
    if (checkbox.type !== 'checkbox') throw new Error('slugField no longer leads with its checkbox')
    const hooks = (checkbox.hooks?.beforeValidate ?? []) as FieldHook[]
    for (const hook of hooks) void hook({ data } as unknown as FieldHookArgs)
    return data
  }

  it('leaves a composed slug byte for byte as posted', () => {
    const slug = 'universität-trier'.normalize('NFC')
    expect(compose({ slug }).slug).toBe(slug)
  })

  it('adds no slug to a write that does not post one', () => {
    expect(compose({ title: 'Renamed' })).toEqual({ title: 'Renamed' })
  })

  it('composes a decomposed slug', () => {
    expect(compose({ slug: 'ku\u0308che' }).slug).toBe('küche')
  })
})
