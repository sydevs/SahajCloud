/**
 * The help text every `slugField()` caller writes, which nothing drew for the
 * whole life of the field (#1481): the factory resolved it into
 * `admin.description`, and neither of `LockedSlugField`'s branches read it.
 *
 * The component's whole contribution is the props it hands Payload's two
 * components, so the stand-ins record them. Asserting the rendered markup would
 * only read the stand-ins back, and no behaviour here lives between mounts
 * (`tests/AGENTS.md`).
 */
import type { SlugFieldClientProps } from 'payload'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server.edge'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const seen = vi.hoisted(
  () =>
    ({}) as {
      description?: unknown
      props?: Partial<SlugFieldClientProps>
    },
)

vi.mock('@payloadcms/ui', () => ({
  FieldDescription: ({ description }: { description?: unknown }) => {
    seen.description = description
    return null
  },
  SlugField: (props: SlugFieldClientProps) => {
    seen.props = props
    return null
  },
}))

// `vi.mock` is hoisted above this, so the component sees the stand-ins.
import LockedSlugField from '@/components/admin/LockedSlugField'

/** Regions' own text, the longest of the five and the only one with a rule in it. */
const REGION_HELP =
  'Stable identifier for Atlas routing (auto-generated from label). Cannot be a route word.'

const render = (props: Partial<SlugFieldClientProps>) =>
  renderToStaticMarkup(
    createElement(LockedSlugField, {
      field: { name: 'slug', type: 'text' },
      path: 'slug',
      useAsSlug: 'title',
      ...props,
    } as SlugFieldClientProps),
  )

describe('LockedSlugField', () => {
  beforeEach(() => {
    delete seen.description
    delete seen.props
  })

  it('draws the description the field declares', () => {
    render({ field: { admin: { description: REGION_HELP }, name: 'slug', type: 'text' } })
    expect(seen.description).toBe(REGION_HELP)
  })

  it('draws nothing for a field that declares none', () => {
    // `FieldDescription` renders `null` for a falsy description
    // (`@payloadcms/ui/dist/fields/FieldDescription/index.js`), so passing the
    // absence on is the whole of "no empty element".
    render({})
    expect(seen.description).toBeUndefined()
  })

  it('merges every read-only rule into the field `SlugField` reads', () => {
    // It reads `field.admin.readOnly` alone, so a derived or a declared
    // read-only that stayed on the props would offer Unlock to a refused save.
    render({ readOnly: true })
    expect(seen.props?.field?.admin?.readOnly).toBe(true)

    render({ field: { admin: { readOnly: true }, name: 'slug', type: 'text' }, readOnly: false })
    expect(seen.props?.field?.admin?.readOnly).toBe(true)
  })

  it('passes on the field a slug is generated from', () => {
    render({ useAsSlug: 'label' })
    expect(seen.props?.useAsSlug).toBe('label')
  })

  it('hands on every prop it was given', () => {
    // `SlugField` is `@experimental`, so the props it reads are its own to
    // change. Naming a subset here would drop the next one silently.
    render({ forceRender: true, permissions: true, schemaPath: 'slug' })
    expect(seen.props).toMatchObject({ forceRender: true, permissions: true, schemaPath: 'slug' })
  })
})
