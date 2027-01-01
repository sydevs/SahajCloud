import type { FieldHook } from 'payload'

import { describe, expect, it } from 'vitest'

import { slugField } from '../../src/fields/slugField'

/**
 * Which saves refuse a reserved slug. A collection without drafts leaves a stored slug alone,
 * so a row that predates a word still saves. One with drafts saves a draft unjudged, so every
 * publish is judged, the slug the draft already holds included.
 */
describe('slugField: a reserved slug', () => {
  /** The refusal a save of `slug` meets, or null where it is let through. */
  const judge = (
    { drafts = false, status, stored }: { drafts?: boolean; status?: string; stored?: string },
    slug: string,
  ): string | null => {
    const [checkbox] = slugField({ reservedSlugs: new Set(['world']) }).fields
    // Last in the chain, after Payload's generator: it judges the slug that gets stored.
    const refuse = (checkbox as { hooks: { beforeChange: FieldHook[] } }).hooks.beforeChange.at(-1)!
    try {
      void refuse({
        collection: { slug: 'things', versions: drafts ? { drafts: {} } : undefined },
        data: { slug, _status: status },
        originalDoc: stored === undefined ? undefined : { slug: stored },
        req: { t: (key: string) => key },
      } as unknown as Parameters<FieldHook>[0])
      return null
    } catch (error) {
      return (error as { data: { errors: { message: string }[] } }).data.errors[0].message
    }
  }

  const refusal = expect.stringContaining('reserved word')

  it('refuses a reserved slug a save brings, however it is cased', () => {
    expect(judge({}, 'world')).toEqual(refusal)
    expect(judge({ stored: 'europe' }, 'World')).toEqual(refusal)
    expect(judge({ drafts: true, status: 'published' }, 'world')).toEqual(refusal)
  })

  it('leaves a stored one alone where the collection has no drafts', () => {
    expect(judge({ stored: 'world' }, 'world')).toBeNull()
  })

  it('lets a draft hold one, and refuses it on every publish', () => {
    expect(judge({ drafts: true, status: 'draft' }, 'world')).toBeNull()
    expect(judge({ drafts: true, status: 'published', stored: 'world' }, 'world')).toEqual(refusal)
  })

  it('accepts any other slug', () => {
    expect(judge({ drafts: true, status: 'published', stored: 'europe' }, 'europe')).toBeNull()
    expect(judge({}, 'worldwide')).toBeNull()
  })
})
