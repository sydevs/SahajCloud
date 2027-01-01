import type { FieldHook, FieldHookArgs } from 'payload'

import { describe, expect, it } from 'vitest'

import { slugField } from '../../src/fields/slugField'

/**
 * What `slugField()` builds, beside the component that draws it
 * (`tests/unit/slug-field-description.spec.ts`).
 *
 * The NFC compose every `slugField` collection runs on a posted slug (#1330):
 * an admin save posts the stored slug back, so a composed one must come out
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

describe('slugField: the help text and its source field', () => {
  const textField = (options: Parameters<typeof slugField>[0]) => {
    const [, text] = slugField(options).fields
    if (text.type !== 'text') throw new Error('slugField no longer puts its text field second')
    return text
  }

  it('resolves {sourceField} to the field the slug is generated from', () => {
    const text = textField({
      useAsSlug: 'name',
      description: 'URL-friendly identifier (auto-generated from {sourceField})',
    })
    expect(text.admin?.description).toBe('URL-friendly identifier (auto-generated from name)')
  })

  it('declares no description for a caller that passes none', () => {
    // `pages` is that caller, and its slug must draw no empty element.
    expect(textField({ useAsSlug: 'title' }).admin?.description).toBeUndefined()
  })

  it('hands the component the field a slug is generated from', () => {
    // Through Payload's own `clientProps`, so the component keeps no default.
    const { components } = textField({ useAsSlug: 'label' }).admin ?? {}
    expect(components?.Field).toMatchObject({ clientProps: { useAsSlug: 'label' } })
  })
})
