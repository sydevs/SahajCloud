/**
 * @vitest-environment jsdom
 *
 * The help text every `slugField()` caller writes, which nothing drew for the
 * whole life of the field: `slugField()` resolved it into `admin.description`,
 * and both of `LockedSlugField`'s branches dropped it (#1481).
 *
 * It needs a DOM because the defect was an element that never rendered, and
 * `FieldDescription` renders nothing at all for a field that declares none —
 * which is the other half of the contract.
 */
import type { TextFieldClient, TextFieldClientProps } from 'payload'

import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * Two `@payloadcms/ui` components, each reproducing only what this component
 * relies on, read from the published 3.97.0 `dist/`:
 *
 * - `fields/FieldDescription/index.js` renders `div.field-description` and
 *   returns `null` for a falsy `description`.
 * - `fields/Slug/index.js` takes read-only from `field.admin`, never from a
 *   `readOnly` prop, and drops its Unlock and Generate buttons when it is set.
 */
vi.mock('@payloadcms/ui', () => ({
  FieldDescription: ({ description, path }: { description?: unknown; path?: string }) =>
    description
      ? createElement('div', { className: `field-description field-description-${path}` }, String(description))
      : null,
  SlugField: ({
    field,
    path,
    useAsSlug,
  }: {
    field: TextFieldClient
    path: string
    useAsSlug: string
  }) => {
    const readOnly = Boolean(field.admin?.readOnly)
    return createElement('div', { className: 'field-type slug-field-component' }, [
      createElement('input', {
        'data-use-as-slug': useAsSlug,
        disabled: readOnly,
        id: `field-${path}`,
        key: 'input',
        readOnly: true,
      }),
      readOnly ? null : createElement('button', { key: 'lock' }, 'Unlock'),
    ])
  },
}))

// `vi.mock` is hoisted above this, so the component sees the stand-ins.
import LockedSlugField from '@/components/admin/LockedSlugField'
import { slugField } from '@/fields/slugField'

const REGION_HELP =
  'Stable identifier for Atlas routing (auto-generated from label). Cannot be a route word.'

describe('LockedSlugField', () => {
  let container: HTMLDivElement
  let root: Root

  const render = (props: Partial<TextFieldClientProps> & { readOnly?: boolean }) => {
    act(() => {
      root.render(
        createElement(LockedSlugField, {
          path: 'slug',
          ...props,
          field: { name: 'slug', type: 'text', label: 'Slug', ...props.field },
        } as TextFieldClientProps),
      )
    })
  }

  const description = () => container.querySelector('.field-description')
  const input = () => container.querySelector('input') as HTMLInputElement

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    document.body.innerHTML = ''
  })

  it('draws the description under an editable slug', () => {
    render({ field: { admin: { description: REGION_HELP } } as TextFieldClient, readOnly: false })
    expect(description()?.textContent).toBe(REGION_HELP)
    expect(container.querySelector('button')).not.toBeNull()
  })

  it('draws the same description under a slug the reader may not update', () => {
    render({ field: { admin: { description: REGION_HELP } } as TextFieldClient, readOnly: true })
    expect(description()?.textContent).toBe(REGION_HELP)
    // The derived `readOnly` has to reach `field.admin`, or Unlock is offered
    // to a manager whose save would be refused.
    expect(input().disabled).toBe(true)
    expect(container.querySelector('button')).toBeNull()
  })

  it('draws no element for a slug that declares no description', () => {
    render({ readOnly: false })
    expect(description()).toBeNull()
  })

  it('hands `SlugField` the field the slug is generated from', () => {
    render({ field: { admin: { custom: { useAsSlug: 'label' } } } as TextFieldClient })
    expect(input().dataset.useAsSlug).toBe('label')
  })
})

describe('slugField', () => {
  it('resolves {sourceField} to the field the slug is generated from', () => {
    const [, text] = slugField({
      useAsSlug: 'name',
      description: 'URL-friendly identifier (auto-generated from {sourceField})',
    }).fields
    if (text.type !== 'text') throw new Error('slugField no longer puts its text field second')
    expect(text.admin?.description).toBe('URL-friendly identifier (auto-generated from name)')
  })
})
