/**
 * What `slugField()` builds, beside the component that draws it
 * (`tests/unit/slug-field-description.spec.ts`).
 *
 * The NFC compose every `slugField` collection runs on a posted slug (#1330):
 * an admin save posts the stored slug back, so a composed one must come out
 * byte for byte as it went in — otherwise the save moves a URL.
 */
import type { FieldHook, FieldHookArgs } from 'payload'

import { describe, expect, it } from 'vitest'

import { slugField } from '../../src/fields/slugField'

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
  const textField = (options?: Parameters<typeof slugField>[0]) => {
    const [, text] = slugField(options).fields
    if (text.type !== 'text') throw new Error('slugField no longer puts its text field second')
    return text
  }

  it('names the source field in the text it defaults', () => {
    expect(textField({ useAsSlug: 'name' }).admin?.description).toBe(
      'URL-friendly identifier (auto-generated from name)',
    )
    expect(textField().admin?.description).toBe(
      'URL-friendly identifier (auto-generated from title)',
    )
  })

  it('lets a caller word its own', () => {
    const text = textField({
      description: 'Stable identifier for Atlas routing',
      useAsSlug: 'label',
    })
    expect(text.admin?.description).toBe('Stable identifier for Atlas routing')
  })

  it('declares none for a caller that blanks it', () => {
    // The opt-out, so a slug can still draw no empty element.
    expect(textField({ description: '' }).admin?.description).toBeUndefined()
  })

  it('hands the component the field a slug is generated from', () => {
    // Through Payload's own `clientProps`, so the component keeps no default.
    const { components } = textField({ useAsSlug: 'label' }).admin ?? {}
    expect(components?.Field).toMatchObject({ clientProps: { useAsSlug: 'label' } })
  })
})
