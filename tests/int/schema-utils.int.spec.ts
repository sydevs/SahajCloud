import type { Payload } from 'payload'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import {
  discoverReferencesForCollection,
  extractId,
  extractIdsFromDocument,
  extractIdsFromLexicalContent,
  groupBySource,
  type FieldReference,
} from '@/jobs/CleanupOrphanedMedia/schemaUtils'

import {
  createLexicalWithGalleryBlock,
  createLexicalWithLayoutBlock,
  createLexicalWithTextBoxBlock,
  createLexicalWithUploadNode,
} from '../utils/lexicalTestHelpers'
import { createTestEnvironment } from '../utils/testHelpers'

// --- Test suite ---

describe('Schema Introspection Utilities', () => {
  let payload: Payload
  let cleanup: () => Promise<void>

  beforeAll(async () => {
    const testEnv = await createTestEnvironment()
    payload = testEnv.payload
    cleanup = testEnv.cleanup
  })

  afterAll(async () => {
    await cleanup()
  })

  // --- discoverReferencesForCollection ---

  describe('discoverReferencesForCollection', () => {
    it('discovers simple upload fields referencing files', () => {
      const refs = discoverReferencesForCollection(payload, 'files')

      // lessons.introAudio is a simple upload field to files
      const introAudioRef = refs.find(
        (r) => r.source.slug === 'lessons' && r.fieldPath === 'introAudio',
      )
      expect(introAudioRef).toBeDefined()
      expect(introAudioRef?.fieldType).toBe('upload')
      expect(introAudioRef?.hasMany).toBe(false)
      expect(introAudioRef?.relationTo).toBe('files')
      expect(introAudioRef?.isLexicalBlock).toBe(false)
    })

    it('discovers array-nested upload fields', () => {
      const refs = discoverReferencesForCollection(payload, 'files')

      // lessons.panels[].media is an upload field inside an array
      const panelsMediaRef = refs.find(
        (r) => r.source.slug === 'lessons' && r.fieldPath === 'panels.*.media',
      )
      expect(panelsMediaRef).toBeDefined()
      expect(panelsMediaRef?.fieldType).toBe('upload')
      expect(panelsMediaRef?.hasMany).toBe(false)
      expect(panelsMediaRef?.relationTo).toBe('files')
    })

    it('discovers upload fields referencing images', () => {
      const refs = discoverReferencesForCollection(payload, 'images')

      // authors.photo is an upload field to images
      const photoRef = refs.find((r) => r.source.slug === 'authors' && r.fieldPath === 'photo')
      expect(photoRef).toBeDefined()
      expect(photoRef?.fieldType).toBe('upload')
      expect(photoRef?.relationTo).toBe('images')

      // lectures.thumbnail
      const lectureThumbRef = refs.find(
        (r) => r.source.slug === 'lectures' && r.fieldPath === 'thumbnail',
      )
      expect(lectureThumbRef).toBeDefined()

      // meditations.thumbnail
      const meditationThumbRef = refs.find(
        (r) => r.source.slug === 'meditations' && r.fieldPath === 'thumbnail',
      )
      expect(meditationThumbRef).toBeDefined()

      // lessons.icon
      const iconRef = refs.find((r) => r.source.slug === 'lessons' && r.fieldPath === 'icon')
      expect(iconRef).toBeDefined()
    })

    it('discovers Lexical richText fields that may contain image references', () => {
      const refs = discoverReferencesForCollection(payload, 'images')

      // Filter to only Lexical marker references from pages.content
      // The new approach creates a single marker reference for richText fields
      // that indicates the field contains Lexical content needing generic traversal
      const lexicalRefs = refs.filter((r) => r.source.slug === 'pages' && r.isLexicalBlock)

      expect(lexicalRefs.length).toBeGreaterThan(0)

      // Should have a marker reference for the content field
      const contentRef = lexicalRefs.find((r) => r.fieldPath === 'content')
      expect(contentRef).toBeDefined()
      expect(contentRef?.isLexicalBlock).toBe(true)
    })

    it('does not include fields referencing other collections', () => {
      const fileRefs = discoverReferencesForCollection(payload, 'files')

      // meditations.narrator references narrators, not files
      const narratorRef = fileRefs.find(
        (r) => r.source.slug === 'meditations' && r.fieldPath === 'narrator',
      )
      expect(narratorRef).toBeUndefined()

      // pages.author references authors, not files
      const authorRef = fileRefs.find((r) => r.source.slug === 'pages' && r.fieldPath === 'author')
      expect(authorRef).toBeUndefined()
    })

    it('skips payload internal collections', () => {
      const refs = discoverReferencesForCollection(payload, 'files')

      // Should not include payload-migrations, payload-preferences, etc.
      const payloadRefs = refs.filter((r) => r.source.slug.startsWith('payload-'))
      expect(payloadRefs).toHaveLength(0)
    })
  })

  // --- extractId ---

  describe('extractId', () => {
    it('extracts ID from number', () => {
      expect(extractId(123)).toBe(123)
    })

    it('extracts ID from string', () => {
      expect(extractId('456')).toBe(456)
    })

    it('extracts ID from populated object', () => {
      expect(extractId({ id: 789, filename: 'test.jpg' })).toBe(789)
      expect(extractId({ id: '101', filename: 'test.jpg' })).toBe(101)
    })

    it('returns null for invalid values', () => {
      expect(extractId(null)).toBeNull()
      expect(extractId(undefined)).toBeNull()
      expect(extractId('not-a-number')).toBeNull()
      expect(extractId({})).toBeNull()
      // Strings that start with numbers but are not fully numeric should return null
      expect(extractId('123abc')).toBeNull()
      expect(extractId('1748234234_abcdef')).toBeNull()
    })
  })

  // --- extractIdsFromDocument ---

  describe('extractIdsFromDocument', () => {
    it('extracts ID from simple field path', () => {
      const doc = { introAudio: 123 }
      const ref: FieldReference = {
        source: { kind: 'collection', slug: 'lessons' },
        fieldPath: 'introAudio',
        fieldType: 'upload',
        hasMany: false,
        relationTo: 'files',
        isLexicalBlock: false,
        localizedAt: [],
      }

      const ids = extractIdsFromDocument(doc, ref, String(ref.relationTo))
      expect(ids.has(123)).toBe(true)
    })

    it('extracts IDs from array path with wildcard', () => {
      const doc = {
        panels: [{ media: 1 }, { media: 2 }, { title: 'No media' }, { media: 3 }],
      }
      const ref: FieldReference = {
        source: { kind: 'collection', slug: 'lessons' },
        fieldPath: 'panels.*.media',
        fieldType: 'upload',
        hasMany: false,
        relationTo: 'files',
        isLexicalBlock: false,
        localizedAt: [],
      }

      const ids = extractIdsFromDocument(doc, ref, String(ref.relationTo))
      expect(ids.has(1)).toBe(true)
      expect(ids.has(2)).toBe(true)
      expect(ids.has(3)).toBe(true)
      expect(ids.size).toBe(3)
    })

    it('extracts IDs from hasMany field', () => {
      const doc = { items: [10, 20, 30] }
      const ref: FieldReference = {
        source: { kind: 'collection', slug: 'gallery' },
        fieldPath: 'items',
        fieldType: 'upload',
        hasMany: true,
        relationTo: 'images',
        isLexicalBlock: false,
        localizedAt: [],
      }

      const ids = extractIdsFromDocument(doc, ref, String(ref.relationTo))
      expect(ids.has(10)).toBe(true)
      expect(ids.has(20)).toBe(true)
      expect(ids.has(30)).toBe(true)
    })

    it('handles populated relationships', () => {
      const doc = {
        photo: { id: 42, filename: 'avatar.jpg', url: '/media/avatar.jpg' },
      }
      const ref: FieldReference = {
        source: { kind: 'collection', slug: 'authors' },
        fieldPath: 'photo',
        fieldType: 'upload',
        hasMany: false,
        relationTo: 'images',
        isLexicalBlock: false,
        localizedAt: [],
      }

      const ids = extractIdsFromDocument(doc, ref, String(ref.relationTo))
      expect(ids.has(42)).toBe(true)
    })

    it('reads rich text at any depth, in every language', () => {
      const text = (id: number) => createLexicalWithUploadNode(id)
      const ref = (fieldPath: string, localizedAt: number[]): FieldReference => ({
        source: { kind: 'global', slug: 'translations' },
        fieldPath,
        fieldType: 'upload',
        hasMany: true,
        relationTo: 'images',
        isLexicalBlock: true,
        localizedAt,
        lexicalFields: new Map(),
      })

      const grouped = { emails: { intro: { en: text(1), fr: text(2) } } }
      expect([...extractIdsFromDocument(grouped, ref('emails.intro', [1]), 'images')]).toEqual([
        1, 2,
      ])
      const rows = { items: [{ body: text(3) }, { body: text(4) }] }
      expect([...extractIdsFromDocument(rows, ref('items.*.body', []), 'images')]).toEqual([3, 4])
    })
  })

  // --- extractIdsFromLexicalContent ---

  describe('extractIdsFromLexicalContent', () => {
    /** A reference to one field inside a block, as the schema walk records it. */
    function blockField(fieldPath: string, hasMany: boolean = false): FieldReference {
      return {
        source: { kind: 'collection', slug: 'pages' },
        fieldPath,
        fieldType: 'upload',
        hasMany,
        relationTo: 'images',
        isLexicalBlock: false,
        localizedAt: [],
      }
    }

    /** The marker reference the schema walk records for a richText field. */
    function lexicalRef(
      lexicalFields: Record<string, FieldReference[]>,
      relationTo: string = 'images',
    ): FieldReference {
      return {
        source: { kind: 'collection', slug: 'pages' },
        fieldPath: 'content',
        fieldType: 'upload',
        hasMany: true,
        relationTo,
        isLexicalBlock: true,
        localizedAt: [],
        lexicalFields: new Map(Object.entries(lexicalFields)),
      }
    }

    it('extracts image ID from TextBoxBlock using generic traversal', () => {
      const content = createLexicalWithTextBoxBlock(100)

      const ids = extractIdsFromLexicalContent(
        content,
        lexicalRef({ textbox: [blockField('image')] }),
        'images',
      )
      expect(ids.has(100)).toBe(true)
    })

    it('extracts image IDs from LayoutBlock items using generic traversal', () => {
      const content = createLexicalWithLayoutBlock([201, 202, 203])

      const ids = extractIdsFromLexicalContent(
        content,
        lexicalRef({ layout: [blockField('items.*.image')] }),
        'images',
      )
      expect(ids.has(201)).toBe(true)
      expect(ids.has(202)).toBe(true)
      expect(ids.has(203)).toBe(true)
    })

    it('extracts image IDs from GalleryBlock using generic traversal', () => {
      const content = createLexicalWithGalleryBlock([301, 302, 303])

      const ids = extractIdsFromLexicalContent(
        content,
        lexicalRef({ 'image-gallery': [blockField('items', true)] }),
        'images',
      )
      expect(ids.has(301)).toBe(true)
      expect(ids.has(302)).toBe(true)
      expect(ids.has(303)).toBe(true)
    })

    it('leaves a block field that points at another collection alone', () => {
      // A block stores a bare id, so only the schema says which collection it
      // names. Counting every id for both made one collection's live document
      // hold the other's trash back (#1118).
      const content = createLexicalWithTextBoxBlock(100)

      const ids = extractIdsFromLexicalContent(
        content,
        lexicalRef({ textbox: [] }, 'files'),
        'files',
      )
      expect(ids.size).toBe(0)
    })

    it('reads an inline block as it reads a block', () => {
      const inline = { type: 'inlineBlock', fields: { blockType: 'badge', image: 55 } }
      const content = { root: { children: [{ type: 'paragraph', children: [inline] }] } }

      const ids = extractIdsFromLexicalContent(
        content,
        lexicalRef({ badge: [blockField('image')] }),
        'images',
      )
      expect([...ids]).toEqual([55])
    })

    it('throws for a block its editor does not declare', () => {
      // Read as holding no media, a retired block would have the run trash its image.
      expect(() =>
        extractIdsFromLexicalContent(createLexicalWithTextBoxBlock(100), lexicalRef({}), 'images'),
      ).toThrow('pages.content holds a "textbox" block')
    })

    it('reads an embedded upload node that names this collection', () => {
      const content = createLexicalWithUploadNode(404)

      const ids = extractIdsFromLexicalContent(content, lexicalRef({}), 'images')
      expect(ids.has(404)).toBe(true)
    })

    it('leaves an embedded upload node naming another collection alone', () => {
      const content = createLexicalWithUploadNode(404)

      const ids = extractIdsFromLexicalContent(content, lexicalRef({}, 'files'), 'files')
      expect(ids.size).toBe(0)
    })

    it('reads the document a link in the text points at', () => {
      const link = {
        type: 'link',
        fields: { linkType: 'internal', doc: { relationTo: 'files', value: 77 } },
      }
      const content = {
        root: { type: 'root', children: [{ type: 'paragraph', children: [link] }] },
      }

      expect([...extractIdsFromLexicalContent(content, lexicalRef({}, 'files'), 'files')]).toEqual([
        77,
      ])
      expect(extractIdsFromLexicalContent(content, lexicalRef({}), 'images').size).toBe(0)
    })

    it('handles empty content gracefully', () => {
      const ref = lexicalRef({ textbox: [blockField('image')] })
      const ids = extractIdsFromLexicalContent(null, ref, 'images')
      expect(ids.size).toBe(0)

      const ids2 = extractIdsFromLexicalContent({}, ref, 'images')
      expect(ids2.size).toBe(0)
    })

    it('handles a block whose array field is empty', () => {
      // Regression: generic traversal must not crash on empty arrays.
      const content = {
        root: {
          type: 'root',
          children: [
            {
              type: 'block',
              version: 2,
              fields: {
                blockType: 'gallery',
                items: [], // no referenced images
              },
            },
          ],
        },
      }
      const ids = extractIdsFromLexicalContent(
        content,
        lexicalRef({ gallery: [blockField('items', true)] }),
        'images',
      )
      expect(ids.size).toBe(0)
    })

    it('collects IDs from sibling blocks inside the same root', () => {
      // Ensures the `children` recursion visits every block in the root
      // (not only the first one). This mirrors real-world pages that embed
      // a TextBoxBlock followed by a GalleryBlock.
      const content = {
        root: {
          type: 'root',
          children: [
            {
              type: 'block',
              version: 2,
              fields: { blockType: 'textbox', image: 11 },
            },
            {
              type: 'block',
              version: 2,
              fields: { blockType: 'gallery', items: [22, 33] },
            },
          ],
        },
      }
      const ids = extractIdsFromLexicalContent(
        content,
        lexicalRef({ textbox: [blockField('image')], gallery: [blockField('items', true)] }),
        'images',
      )
      expect(ids.has(11)).toBe(true)
      expect(ids.has(22)).toBe(true)
      expect(ids.has(33)).toBe(true)
    })
  })

  // --- groupBySource ---

  describe('groupBySource', () => {
    it('groups references by the collection or global they are read from', () => {
      const refs: FieldReference[] = [
        {
          source: { kind: 'collection', slug: 'lessons' },
          fieldPath: 'introAudio',
          fieldType: 'upload',
          hasMany: false,
          relationTo: 'files',
          isLexicalBlock: false,
          localizedAt: [],
        },
        {
          source: { kind: 'collection', slug: 'lessons' },
          fieldPath: 'panels.*.media',
          fieldType: 'upload',
          hasMany: false,
          relationTo: 'files',
          isLexicalBlock: false,
          localizedAt: [],
        },
        {
          source: { kind: 'collection', slug: 'authors' },
          fieldPath: 'photo',
          fieldType: 'upload',
          hasMany: false,
          relationTo: 'images',
          isLexicalBlock: false,
          localizedAt: [],
        },
      ]

      // A global may share a collection's slug, and each is read its own way.
      const global: FieldReference = { ...refs[2], source: { kind: 'global', slug: 'authors' } }

      expect(groupBySource([...refs, global])).toEqual([[refs[0], refs[1]], [refs[2]], [global]])
    })
  })

  // --- Auto-Detection Test ---

  describe('Auto-Detection', () => {
    it('automatically discovers all known file references without hardcoding', () => {
      // This test verifies that the schema introspection finds all known references
      // If a new collection with file references is added, this test should still pass
      // (unless we add specific assertions for new collections)

      const fileRefs = discoverReferencesForCollection(payload, 'files')

      // Get collection names that reference files
      const collectionsWithFiles = new Set(fileRefs.map((r) => r.source.slug))

      // lessons should be discovered (introAudio, panels[].media)
      expect(collectionsWithFiles.has('lessons')).toBe(true)

      // Verify the expected number of file references from lessons
      const lessonFileRefs = fileRefs.filter((r) => r.source.slug === 'lessons')
      expect(lessonFileRefs.length).toBeGreaterThanOrEqual(2)
    })

    it('automatically discovers all known image references without hardcoding', () => {
      const imageRefs = discoverReferencesForCollection(payload, 'images')

      // Get collection names that reference images
      const collectionsWithImages = new Set(imageRefs.map((r) => r.source.slug))

      // These collections should be discovered automatically
      expect(collectionsWithImages.has('authors')).toBe(true)
      expect(collectionsWithImages.has('lectures')).toBe(true)
      expect(collectionsWithImages.has('meditations')).toBe(true)
      expect(collectionsWithImages.has('lessons')).toBe(true)
      expect(collectionsWithImages.has('pages')).toBe(true) // Lexical blocks

      // Verify we found at least the expected number of image references
      // (This number may grow as new collections are added, which is fine)
      expect(imageRefs.length).toBeGreaterThanOrEqual(5)
    })

    it('would detect a hypothetical new collection with media fields', () => {
      // This test demonstrates that the introspection mechanism would work
      // for any collection that follows Payload's field patterns.

      // We can verify this by checking that the introspection correctly
      // handles all field types that might contain references

      const fileRefs = discoverReferencesForCollection(payload, 'files')
      const imageRefs = discoverReferencesForCollection(payload, 'images')

      // Both should return arrays (even if empty)
      expect(Array.isArray(fileRefs)).toBe(true)
      expect(Array.isArray(imageRefs)).toBe(true)

      // Verify we have references of different structural types
      const hasSimpleField = fileRefs.some((r) => !r.fieldPath.includes('*'))
      const hasArrayField = fileRefs.some((r) => r.fieldPath.includes('*'))

      expect(hasSimpleField).toBe(true)
      expect(hasArrayField).toBe(true)

      // Verify we have both regular and Lexical block references for images
      const hasLexicalBlock = imageRefs.some((r) => r.isLexicalBlock)
      const hasRegularField = imageRefs.some((r) => !r.isLexicalBlock)

      expect(hasLexicalBlock).toBe(true)
      expect(hasRegularField).toBe(true)
    })
  })
})
