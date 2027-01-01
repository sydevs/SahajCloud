import { describe, expect, it } from 'vitest'

import { slugField } from '../../src/fields/slugField'

/**
 * Which saves refuse a reserved slug. A collection without drafts leaves a stored slug alone,
 * so a row that predates a word still saves. One with drafts saves a draft unjudged, so its
 * publish is the first save that can refuse the slug the draft already holds.
 */
describe('slugField: a reserved slug', () => {
  type Judge = (value: string, options: unknown) => Promise<string | true>

  const judge = (
    { drafts = false, stored }: { drafts?: boolean; stored?: string },
    value: string,
  ) => {
    const [, text] = slugField({
      collectionSlug: 'things',
      reservedSlugs: new Set(['world']),
    }).fields
    if (text.type !== 'text') throw new Error('slugField no longer ends with its text field')
    const payload = {
      collections: { things: { config: { versions: drafts ? { drafts: {} } : undefined } } },
      find: () => Promise.resolve({ totalDocs: 0 }),
    }
    return (text.validate as unknown as Judge)(value, { previousValue: stored, req: { payload } })
  }

  const refusal = expect.stringContaining('reserved word')

  it('refuses a reserved slug a save brings, however it is cased', async () => {
    await expect(judge({}, 'world')).resolves.toEqual(refusal)
    await expect(judge({ stored: 'europe' }, 'World')).resolves.toEqual(refusal)
    await expect(judge({ drafts: true }, 'world')).resolves.toEqual(refusal)
  })

  it('leaves a stored one alone where the collection has no drafts', async () => {
    await expect(judge({ stored: 'world' }, 'world')).resolves.toBe(true)
  })

  it('refuses the slug a draft already holds, on the publish that first judges it', async () => {
    await expect(judge({ drafts: true, stored: 'world' }, 'world')).resolves.toEqual(refusal)
  })

  it('accepts any other slug', async () => {
    await expect(judge({ drafts: true, stored: 'europe' }, 'europe')).resolves.toBe(true)
    await expect(judge({}, 'worldwide')).resolves.toBe(true)
  })
})
