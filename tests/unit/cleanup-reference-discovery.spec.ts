/**
 * What the schema walk records about a reference, and what the extraction then
 * reads. Both halves decide whether a file in use reads as an orphan, and
 * CleanupOrphanedMedia trashes orphans (#977).
 */
import type { Block, Field, Payload } from 'payload'

import { describe, expect, it } from 'vitest'

import {
  discoverReferencesForCollection,
  extractIdsFromDocument,
  localeValues,
  type FieldReference,
} from '@/jobs/CleanupOrphanedMedia/schemaUtils'

/** Discover references to `files` in a collection made of `fields`. */
function walk(fields: Field[], globalFields: Field[] = []): FieldReference[] {
  const payload = {
    collections: { lessons: { config: { fields } } },
    globals: { config: [{ slug: 'app-config', fields: globalFields }] },
  } as unknown as Payload
  return discoverReferencesForCollection(payload, 'files')
}

const media: Field = { name: 'media', type: 'upload', relationTo: 'files' }

function reference(fieldPath: string, localizedAt: number[]): FieldReference {
  return {
    source: { kind: 'collection', slug: 'lessons' },
    fieldPath,
    fieldType: 'upload',
    hasMany: false,
    relationTo: 'files',
    isLexicalBlock: false,
    localizedAt,
  }
}

/** The same reference, as the walk records it for a polymorphic field. */
function polymorphicReference(fieldPath: string): FieldReference {
  return { ...reference(fieldPath, []), relationTo: ['meditations', 'files'] }
}

describe('discoverReferencesForCollection', () => {
  it('records the localized array, not the item it holds', () => {
    const fields: Field[] = [{ name: 'panels', type: 'array', localized: true, fields: [media] }]

    expect(walk(fields)).toEqual([
      expect.objectContaining({ fieldPath: 'panels.*.media', localizedAt: [0] }),
    ])
  })

  it('records nothing for the same array unlocalized', () => {
    const fields: Field[] = [{ name: 'panels', type: 'array', fields: [media] }]

    expect(walk(fields)).toEqual([
      expect.objectContaining({ fieldPath: 'panels.*.media', localizedAt: [] }),
    ])
  })

  it('records a localized upload field at its own segment', () => {
    const fields: Field[] = [{ ...media, localized: true } as Field]

    expect(walk(fields)).toEqual([
      expect.objectContaining({ fieldPath: 'media', localizedAt: [0] }),
    ])
  })

  it('records a reference a global holds, marked as one', () => {
    const tracks: Field = { name: 'tracks', type: 'array', fields: [media] }

    expect(walk([], [tracks])).toEqual([
      { ...reference('tracks.*.media', []), source: { kind: 'global', slug: 'app-config' } },
    ])
  })

  it('names a field under a named tab without a leading dot', () => {
    // AppCards nests named tabs inside unnamed ones, so the path starts empty
    // and `.default.media` was never a key any document had.
    const fields: Field[] = [
      {
        type: 'tabs',
        tabs: [
          {
            label: 'Appearance',
            fields: [{ type: 'tabs', tabs: [{ name: 'default', fields: [media] }] }],
          },
        ],
      },
    ]

    expect(walk(fields)).toEqual([
      expect.objectContaining({ fieldPath: 'default.media', localizedAt: [] }),
    ])
  })
})

describe('discoverReferencesForCollection, Lexical blocks', () => {
  /** A richText field over an editor config, shaped as Payload sanitizes it. */
  const richText = (editorConfig?: unknown): Field =>
    ({ name: 'content', type: 'richText', editor: { editorConfig } }) as unknown as Field

  /** One whose editor accepts `blocks`: the blocks feature answers for its `block` node. */
  const richTextOver = (blocks: Block[]): Field =>
    richText({
      features: {
        getSubFields: new Map([
          [
            'block',
            () => (blocks.length ? [{ name: 'lexical_blocks', type: 'blocks', blocks }] : []),
          ],
        ]),
      },
    })

  it('records every block, each with the fields that point at the target and no other', () => {
    const blocks = [
      { slug: 'textbox', fields: [{ name: 'image', type: 'upload', relationTo: 'images' }] },
      { slug: 'layout', fields: [{ name: 'items', type: 'array', fields: [media] }] },
    ] as Block[]

    const references = walk([richTextOver(blocks)])

    expect(references).toHaveLength(1)
    expect(references[0].lexicalFields).toEqual(
      new Map([
        ['textbox', []],
        ['layout', [reference('items.*.media', [])]],
      ]),
    )
  })

  it('leaves a block reference unmarked, so the path is what reads it', () => {
    const blocks = [{ slug: 'layout', fields: [media] }] as Block[]

    const [blockRef] = walk([richTextOver(blocks)])[0].lexicalFields!.get('layout')!

    expect(blockRef.isLexicalBlock).toBe(false)
  })

  it('records no block for an editor that accepts none, or whose shape Payload has moved', () => {
    // The scan refuses the first block it meets in either (`extractIdsFromLexicalContent`).
    const moved = {
      features: { getSubFields: new Map([['block', () => [{ name: 'blocks', type: 'group' }]]]) },
    }

    expect(walk([richTextOver([])])[0].lexicalFields).toEqual(new Map())
    for (const editorConfig of [{ features: { getSubFields: new Map() } }, moved, undefined]) {
      expect(walk([richText(editorConfig)])[0].lexicalFields).toEqual(new Map())
    }
  })

  it('records inline blocks beside blocks, joining two of one slug', () => {
    const answer = (fields: Field[]) => () => [
      { name: 'lexical', type: 'blocks', blocks: [{ slug: 'badge', fields }] },
    ]
    const icon: Field = { name: 'icon', type: 'upload', relationTo: 'files' }
    const getSubFields = new Map([
      ['block', answer([media])],
      ['inlineBlock', answer([icon])],
    ])

    expect(walk([richText({ features: { getSubFields } })])[0].lexicalFields).toEqual(
      new Map([['badge', [reference('media', []), reference('icon', [])]]]),
    )
  })
})

describe('extractIdsFromDocument', () => {
  it('reads every language of a localized array', () => {
    const doc = { panels: { en: [{ media: 1 }], fr: [{ media: 2 }] } }

    const ids = extractIdsFromDocument(doc, reference('panels.*.media', [0]), 'files')

    expect([...ids].sort()).toEqual([1, 2])
  })

  it('reads a group whose subfields are named like locales as one value', () => {
    // Nothing marked this segment, so the keys are subfield names and the
    // value under `en` is the reference — not a translation of the group.
    const doc = { translations: { en: 7, fr: 8 } }

    const ids = extractIdsFromDocument(doc, reference('translations.en', []), 'files')

    expect([...ids]).toEqual([7])
  })

  it('reads a field under a named tab', () => {
    const doc = { default: { media: 9 } }

    const ids = extractIdsFromDocument(doc, reference('default.media', []), 'files')

    expect([...ids]).toEqual([9])
  })

  /**
   * ⚠ **A polymorphic value is `{ relationTo, value }` at depth 0**, so a
   * reader that only knows `.id` answers nothing and the file reads as an
   * orphan — which the job trashes. `transcripts.source` is the live case:
   * a transcript's hold on its recording would be invisible (#1043).
   */
  it('reads the id a polymorphic value carries for this target', () => {
    const doc = { source: { relationTo: 'files', value: 11 } }

    const ids = extractIdsFromDocument(doc, polymorphicReference('source'), 'files')

    expect([...ids]).toEqual([11])
  })

  /**
   * ⚠ **And the other half, which a blind `obj.value` would get wrong.** Each
   * collection numbers its own rows, so reading the id without checking the
   * target would let meditation 11 protect file 11 from the sweep — worse than
   * the bug above, because it keeps a file nothing references.
   */
  it('ignores a polymorphic value naming another collection', () => {
    const doc = { source: { relationTo: 'meditations', value: 11 } }

    const ids = extractIdsFromDocument(doc, polymorphicReference('source'), 'files')

    expect([...ids]).toEqual([])
  })

  it('reads a populated polymorphic value for this target', () => {
    const doc = { source: { relationTo: 'files', value: { id: 12, filename: 'cues.mp3' } } }

    const ids = extractIdsFromDocument(doc, polymorphicReference('source'), 'files')

    expect([...ids]).toEqual([12])
  })
})

describe('localeValues', () => {
  it('splits a locale map only where the walk recorded one', () => {
    const map = { en: [{ media: 1 }], fr: [{ media: 2 }] }

    expect(localeValues(map, true)).toEqual([[{ media: 1 }], [{ media: 2 }]])
    expect(localeValues(map, false)).toEqual([map])
  })

  it('leaves an array, a scalar and an empty object alone', () => {
    expect(localeValues([{ media: 1 }], true)).toEqual([[{ media: 1 }]])
    expect(localeValues(7, true)).toEqual([7])
    expect(localeValues({}, true)).toEqual([])
  })
})
