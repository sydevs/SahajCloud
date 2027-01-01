import type { FieldHook } from 'payload'

import { describe, expect, it } from 'vitest'

import { slugField } from '../../src/fields/slugField'

/**
 * Which saves refuse a reserved slug: the one that brings it. A stored slug is left alone, so a
 * row that predates a word still saves. That a draft save is judged too is the hook's place in
 * the chain, which `pages.int.spec.ts` holds.
 */
describe('slugField: a reserved slug', () => {
  /** The refusal a save of `slug` meets, or null where it is let through. */
  const judge = (stored: string | undefined, slug: string): string | null => {
    const [checkbox] = slugField({ reservedSlugs: new Set(['world']) }).fields
    // Last in the chain, after Payload's generator: it judges the slug that gets stored.
    const refuse = (checkbox as { hooks: { beforeChange: FieldHook[] } }).hooks.beforeChange.at(-1)!
    try {
      void refuse({
        collection: { slug: 'things' },
        data: { slug },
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
    expect(judge(undefined, 'world')).toEqual(refusal)
    expect(judge('europe', 'World')).toEqual(refusal)
  })

  it('leaves a stored one alone', () => {
    expect(judge('world', 'world')).toBeNull()
  })

  it('accepts any other slug', () => {
    expect(judge('europe', 'europe')).toBeNull()
    expect(judge(undefined, 'worldwide')).toBeNull()
  })
})
