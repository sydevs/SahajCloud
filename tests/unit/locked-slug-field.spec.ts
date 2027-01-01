import type { TextFieldClientProps } from 'payload'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

import LockedSlugField from '@/components/admin/LockedSlugField'

const auth = vi.hoisted(() => ({ type: 'admin' }))
vi.mock('@payloadcms/ui', () => ({
  FieldDescription: ({ description }: { description: string }) => `[${description}]`,
  FieldLabel: () => null,
  SlugField: () => 'editable',
  TextInput: ({ description }: { description?: string }) => description && `[${description}]`,
  useAuth: () => ({ user: { collection: 'managers', type: auth.type } }),
  useField: () => ({ value: 'paris' }),
}))

/** Payload's own `SlugField` draws no description, so `LockedSlugField` draws it. */
describe('LockedSlugField', () => {
  const render = (type: string, description: string) => {
    auth.type = type
    const field = { name: 'slug', type: 'text', admin: { description } }
    return renderToStaticMarkup(
      createElement(LockedSlugField, { field, path: 'slug' } as unknown as TextFieldClientProps),
    )
  }

  it.each(['admin', 'manager'])('draws a declared description for an %s', (type) => {
    expect(render(type, 'Help text')).toContain('[Help text]')
  })
})
