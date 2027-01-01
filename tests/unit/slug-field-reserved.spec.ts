import type { FieldHook } from 'payload'

import { describe, expect, it } from 'vitest'

import { slugField } from '../../src/fields/slugField'

/**
 * Which saves refuse a reserved or taken slug: the one that brings it. A stored slug is left alone, so a
 * row that predates a word still saves. That a draft save is judged too is the hook's place in
 * the chain, which `pages.int.spec.ts` holds.
 */
describe('slugField: a slug a save may not bring', () => {
  /** The refusal a save of `slug` meets, or null where it is let through. */
  const judge = async (
    stored: string | undefined,
    slug: string,
    { status = 'published', taken = false } = {},
  ): Promise<string | null> => {
    const [checkbox] = slugField({ reservedSlugs: new Set(['world']) }).fields
    // Last in the chain, after Payload's generator: it judges the slug that gets stored.
    const refuse = (checkbox as { hooks: { beforeChange: FieldHook[] } }).hooks.beforeChange.at(-1)!
    try {
      await refuse({
        collection: { slug: 'things' },
        data: { slug, _status: status },
        operation: stored === undefined ? 'create' : 'update',
        originalDoc: stored === undefined ? undefined : { id: 1, slug: stored },
        req: {
          t: (key: string) => key,
          payload: { count: async () => ({ totalDocs: taken ? 1 : 0 }) },
        },
      } as unknown as Parameters<FieldHook>[0])
      return null
    } catch (error) {
      return (error as { data: { errors: { message: string }[] } }).data.errors[0].message
    }
  }

  const refusal = expect.stringContaining('is reserved')

  it('refuses a reserved slug a save brings, however it is cased', async () => {
    expect(await judge(undefined, 'world')).toEqual(refusal)
    expect(await judge('europe', 'World')).toEqual(refusal)
  })

  it('leaves a stored one alone', async () => {
    expect(await judge('world', 'world')).toBeNull()
  })

  it('accepts any other slug', async () => {
    expect(await judge('europe', 'europe')).toBeNull()
    expect(await judge(undefined, 'worldwide')).toBeNull()
  })

  it('refuses a slug another document holds, on a draft save too', async () => {
    const taken = { status: 'draft', taken: true }
    expect(await judge(undefined, 'paris', taken)).toContain('already in use')
    expect(await judge('europe', 'paris', taken)).toContain('already in use')
  })

  it('lets a draft already holding a taken slug save, and refuses its publish', async () => {
    expect(await judge('paris', 'paris', { status: 'draft', taken: true })).toBeNull()
    expect(await judge('paris', 'paris', { taken: true })).toContain('already in use')
  })
})
