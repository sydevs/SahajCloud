import type { Payload, PayloadRequest } from 'payload'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import {
  createLexicalWithGalleryBlock,
  createLexicalWithLayoutBlock,
  createLexicalWithTextBoxBlock,
  uniqueId,
} from '../utils/lexicalTestHelpers'
import { placePages } from '../utils/servicePages'
import { testData } from '../utils/testData'
import { createTestEnvironment } from '../utils/testHelpers'

// Mock the Nirmala Vidya API client — testData.createLecture() triggers the
// beforeChange hook which calls fetchNirmalaVidyaVideo
vi.mock('@/lib/lectures/nirmalaVidyaApi', async () => {
  return {
    extractVimeoId: vi.fn((url: string) => {
      const match = url.match(/\/(\d+)(?:[/?#]|$)/)
      return match?.[1] ?? null
    }),
    fetchNirmalaVidyaVideo: vi.fn().mockResolvedValue({
      title: 'Test Lecture',
      thumbnailUrl: 'https://example.com/thumbnail.jpg',
      hlsUrl: 'https://example.com/video.m3u8',
      subtitles: [],
    }),
  }
})

// --- Types ---

interface CleanupResult {
  permanentlyDeletedFiles: number
  permanentlyDeletedImages: number
  trashedFiles: number
  trashedImages: number
  skippedImages: number
  skippedReferenced: number
  errors: number
  dryRun: boolean
}

// --- Helper functions ---

/** Backdate createdAt to bypass grace period (24 hours) */
async function backdateCreatedAt(
  payload: Payload,
  collection: 'files' | 'images',
  id: number,
  hoursAgo: number = 48,
): Promise<void> {
  const pastDate = new Date()
  pastDate.setHours(pastDate.getHours() - hoursAgo)

  await payload.update({
    collection,
    id,
    data: {
      createdAt: pastDate.toISOString(),
    },
  })
}

/**
 * Run cleanup job by invoking handler directly with a test-friendly date range.
 * This date range includes files backdated to 48 hours ago but excludes files
 * created "now" (respecting the 24h grace period).
 */
async function runCleanupJob(
  payload: Payload,
  overrides: Record<string, unknown> = {},
): Promise<CleanupResult> {
  const { CleanupOrphanedMedia } = await import('@/jobs/CleanupOrphanedMedia/CleanupOrphanedMedia')

  const mockReq = {
    payload,
  } as PayloadRequest

  // Test-friendly date range that:
  // - Includes files backdated to 48 hours ago
  // - Excludes files created "now" (respecting grace period)
  const rangeStart = new Date()
  rangeStart.setHours(rangeStart.getHours() - 72)
  const rangeEnd = new Date()
  rangeEnd.setHours(rangeEnd.getHours() - 25) // Outside 24h grace period

  // The handler type can be a string (for queued jobs) or function (inline)
  // Our job uses inline handler, so we can safely call it
  const handler = CleanupOrphanedMedia.handler as (args: {
    req: PayloadRequest
    input: Record<string, unknown>
  }) => Promise<{ output: CleanupResult }>
  const result = await handler({
    req: mockReq,
    input: {
      rangeStart: rangeStart.toISOString(),
      rangeEnd: rangeEnd.toISOString(),
      maxOperations: 6,
      ...overrides,
    },
  })
  return result.output
}

/**
 * Put a document in the trash long enough ago that Phase A may delete it.
 *
 * ⚠ Phase A only deletes trash older than TRASH_RETENTION_DAYS, so a fixture
 * trashed at `new Date()` is never touched — which is the point, and also what
 * made every Phase A case here pass before the threshold existed.
 */
async function trashLongAgo(
  payload: Payload,
  collection: 'files' | 'images',
  id: number,
): Promise<void> {
  const longAgo = new Date()
  longAgo.setDate(longAgo.getDate() - 60)
  await payload.update({ collection, id, data: { deletedAt: longAgo.toISOString() } })
}

/**
 * Run cleanup job with the default scan window (`orphanScanWindow()`).
 * Used for tests that verify the window the scheduled run scans.
 */
async function runCleanupJobWithDefaultRange(payload: Payload): Promise<CleanupResult> {
  const { CleanupOrphanedMedia } = await import('@/jobs/CleanupOrphanedMedia/CleanupOrphanedMedia')

  const mockReq = {
    payload,
  } as PayloadRequest

  // Do not pass testDateRange - uses default month-based calculation
  const handler = CleanupOrphanedMedia.handler as (args: {
    req: PayloadRequest
    input: Record<string, unknown>
  }) => Promise<{ output: CleanupResult }>
  const result = await handler({ req: mockReq, input: {} })
  return result.output
}

/** Check if file exists in database (not trashed) */
async function fileExists(payload: Payload, id: number): Promise<boolean> {
  const result = await payload.find({
    collection: 'files',
    where: { id: { equals: id } },
    limit: 1,
  })
  return result.docs.length > 0
}

/** Check if image exists in database (not trashed) */
async function imageExists(payload: Payload, id: number): Promise<boolean> {
  const result = await payload.find({
    collection: 'images',
    where: { id: { equals: id } },
    limit: 1,
  })
  return result.docs.length > 0
}

/**
 * Check if file is in trash
 * Note: trash: true is required to include soft-deleted documents in query results
 */
async function fileInTrash(payload: Payload, id: number): Promise<boolean> {
  const result = await payload.find({
    collection: 'files',
    where: {
      and: [{ id: { equals: id } }, { deletedAt: { exists: true } }],
    },
    limit: 1,
    trash: true, // Include soft-deleted documents in results
  })
  return result.docs.length > 0
}

/**
 * Check if image is in trash
 * Note: trash: true is required to include soft-deleted documents in query results
 */
async function imageInTrash(payload: Payload, id: number): Promise<boolean> {
  const result = await payload.find({
    collection: 'images',
    where: {
      and: [{ id: { equals: id } }, { deletedAt: { exists: true } }],
    },
    limit: 1,
    trash: true, // Include soft-deleted documents in results
  })
  return result.docs.length > 0
}

// --- Test suite ---

describe('CleanupOrphanedMedia Job', () => {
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

  // --- Phase a: permanent deletion ---

  describe('Phase A: Permanent Deletion', () => {
    it('permanently deletes trashed files', async () => {
      // Create a file and soft-delete it (move to trash)
      // Note: payload.delete() hard-deletes. Use update() to set deletedAt for soft delete
      const file = await testData.createFile(payload)
      await trashLongAgo(payload, 'files', file.id)

      // Verify file is in trash
      expect(await fileInTrash(payload, file.id)).toBe(true)

      const result = await runCleanupJob(payload)

      // Verify permanent deletion
      expect(result.permanentlyDeletedFiles).toBeGreaterThanOrEqual(1)

      // Verify file no longer exists (even in trash)
      const trashedFiles = await payload.find({
        collection: 'files',
        where: {
          and: [{ id: { equals: file.id } }, { deletedAt: { exists: true } }],
        },
        trash: true,
      })
      expect(trashedFiles.docs).toHaveLength(0)
    })

    it('permanently deletes trashed images', async () => {
      // Create an image and soft-delete it (move to trash)
      // Note: payload.delete() hard-deletes. Use update() to set deletedAt for soft delete
      const image = await testData.createMediaImage(payload)
      await trashLongAgo(payload, 'images', image.id)

      // Verify image is in trash
      expect(await imageInTrash(payload, image.id)).toBe(true)

      const result = await runCleanupJob(payload)

      // Verify permanent deletion
      expect(result.permanentlyDeletedImages).toBeGreaterThanOrEqual(1)

      // Verify image no longer exists (even in trash)
      const trashedImages = await payload.find({
        collection: 'images',
        where: {
          and: [{ id: { equals: image.id } }, { deletedAt: { exists: true } }],
        },
        trash: true,
      })
      expect(trashedImages.docs).toHaveLength(0)
    })
  })

  // --- Phase b: file orphan detection ---

  describe('Phase B: File Orphan Detection', () => {
    it('trashes orphaned files (no references)', async () => {
      // Create an orphan file and backdate it
      const file = await testData.createFile(payload)
      await backdateCreatedAt(payload, 'files', file.id)

      // Verify file exists
      expect(await fileExists(payload, file.id)).toBe(true)

      const result = await runCleanupJob(payload)

      // Verify file was trashed (not permanently deleted)
      expect(result.trashedFiles).toBeGreaterThanOrEqual(1)
      expect(await fileInTrash(payload, file.id)).toBe(true)
    })

    it('preserves files referenced by lessons.introAudio', async () => {
      // Create a file for introAudio
      const file = await testData.createFile(payload)
      await backdateCreatedAt(payload, 'files', file.id)

      // Create lesson with this file as introAudio
      await testData.createLesson(payload, { introAudio: file.id })

      await runCleanupJob(payload)

      // Verify file is preserved (not trashed)
      expect(await fileExists(payload, file.id)).toBe(true)
      expect(await fileInTrash(payload, file.id)).toBe(false)
    })

    it('fails, trashing nothing, where a page holds a block its editor does not declare', async () => {
      const orphan = await testData.createFile(payload)
      await backdateCreatedAt(payload, 'files', orphan.id)
      const page = await testData.createPage(payload)
      const store = (content: unknown) =>
        payload.db.updateOne({
          collection: 'pages',
          id: page.id,
          data: { content: { en: content } },
        })
      await store({
        root: { type: 'root', children: [{ type: 'block', fields: { blockType: 'retired' } }] },
      })

      try {
        await expect(runCleanupJob(payload)).rejects.toThrow(
          `cannot read pages ${page.id}: content holds a "retired" block`,
        )
        expect(await fileInTrash(payload, orphan.id)).toBe(false)
      } finally {
        await payload.delete({ collection: 'pages', id: page.id })
      }
    })

    it('preserves a file embedded only in the message block of a form', async () => {
      const file = await testData.createFile(payload)
      await backdateCreatedAt(payload, 'files', file.id)
      const upload = {
        type: 'upload',
        version: 3,
        id: uniqueId(),
        fields: {},
        format: '',
        relationTo: 'files',
        value: file.id,
      }
      const message = {
        root: {
          type: 'root',
          version: 1,
          direction: null,
          format: '',
          indent: 0,
          children: [upload],
        },
      }
      const form = await payload.create({
        collection: 'forms',
        data: {
          title: 'Retreat sign-up',
          confirmationType: 'redirect',
          redirect: { url: '/thanks' },
          fields: [
            { blockType: 'email', name: 'email', label: 'Email' },
            { blockType: 'textarea', name: 'body', label: 'Message' },
            { blockType: 'message', message },
          ],
        } as never,
      })

      await runCleanupJob(payload)
      await payload.delete({ collection: 'forms', id: form.id })

      expect(await fileInTrash(payload, file.id)).toBe(false)
    })

    it('preserves files only a global references', async () => {
      const audio = await testData.createFile(payload)
      const subtitles = await testData.createFile(payload)
      for (const file of [audio, subtitles]) await backdateCreatedAt(payload, 'files', file.id)
      // Beneath validation, as `placePages` writes it: the configuration demands far more.
      await placePages(payload, 'app', {})
      const track = { id: 'cool', identifier: 'BH-COOL', audio: audio.id, subtitles: subtitles.id }
      await payload.db.updateGlobal({
        slug: 'wm-app-config',
        data: { vibeCheckTracks: { en: [track] } },
      })

      await runCleanupJob(payload)

      expect(await fileInTrash(payload, audio.id)).toBe(false)
      expect(await fileInTrash(payload, subtitles.id)).toBe(false)
    })

    it('preserves files referenced by lessons.panels[].media', async () => {
      const videoFile = await testData.createFile(payload, {}, 'video-30s.mp4')
      await backdateCreatedAt(payload, 'files', videoFile.id)

      // Create lesson with media panel
      await testData.createLesson(payload, {
        panels: [
          {
            title: 'Cover Panel',
            text: 'Test text',
          },
          {
            media: videoFile.id,
          },
        ],
      })

      await runCleanupJob(payload)

      // Verify file is preserved
      expect(await fileExists(payload, videoFile.id)).toBe(true)
      expect(await fileInTrash(payload, videoFile.id)).toBe(false)
    })
  })

  // --- Phase b: image orphan detection ---

  describe('Phase B: Image Orphan Detection', () => {
    it('trashes orphaned images (no references, only auto-generated orientation tags)', async () => {
      // Create an orphan image and backdate it
      // Note: Images now get orientation tags automatically via beforeChange hook
      // The cleanup job ignores orientation tags when determining orphan status
      const image = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', image.id)

      // Verify image exists (it should have auto-generated orientation tag)
      expect(await imageExists(payload, image.id)).toBe(true)

      const result = await runCleanupJob(payload)

      // Verify image was trashed (orientation tags do not protect from cleanup)
      expect(result.trashedImages).toBeGreaterThanOrEqual(1)
      expect(await imageInTrash(payload, image.id)).toBe(true)
    })

    it('preserves images with tags (even if unreferenced)', async () => {
      // Image tags are now inline enum strings
      // Use a non-orientation tag to test preservation
      const preserveTag = 'thumbnail'

      const image = await testData.createMediaImage(payload, { tags: [preserveTag] })
      await backdateCreatedAt(payload, 'images', image.id)

      const result = await runCleanupJob(payload)

      // Verify image was skipped (not trashed)
      expect(result.skippedImages).toBeGreaterThanOrEqual(1)
      expect(await imageExists(payload, image.id)).toBe(true)
      expect(await imageInTrash(payload, image.id)).toBe(false)
    })

    it('preserves images referenced by authors.photo', async () => {
      // Create an image for author
      const image = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', image.id)

      // Create author with this photo (unique name to avoid slug collision)
      await testData.createAuthor(payload, { name: `Author ${uniqueId()}`, photo: image.id })

      await runCleanupJob(payload)

      // Verify image is preserved
      expect(await imageExists(payload, image.id)).toBe(true)
      expect(await imageInTrash(payload, image.id)).toBe(false)
    })

    it('preserves images referenced by lectures.thumbnail', async () => {
      // Create an image for lecture thumbnail
      const image = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', image.id)

      await testData.createLecture(payload, { thumbnail: image.id })

      await runCleanupJob(payload)

      // Verify image is preserved
      expect(await imageExists(payload, image.id)).toBe(true)
      expect(await imageInTrash(payload, image.id)).toBe(false)
    })

    it('preserves images referenced by meditations.thumbnail', async () => {
      // Create an image for meditation thumbnail
      const image = await testData.createMeditationThumbnail(payload)
      await backdateCreatedAt(payload, 'images', image.id)

      // Create meditation with this thumbnail (auto-creates narrator)
      await testData.createMeditation(payload, { thumbnail: image.id })

      await runCleanupJob(payload)

      // Verify image is preserved
      expect(await imageExists(payload, image.id)).toBe(true)
      expect(await imageInTrash(payload, image.id)).toBe(false)
    })

    it('preserves images referenced by lessons.icon', async () => {
      // Create an image for lesson icon
      // Note: lesson.icon references 'images' collection
      const image = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', image.id)

      await testData.createLesson(payload, { icon: image.id })

      await runCleanupJob(payload)

      // Verify image is preserved
      expect(await imageExists(payload, image.id)).toBe(true)
      expect(await imageInTrash(payload, image.id)).toBe(false)
    })

    it('preserves images referenced in pages TextBoxBlock', async () => {
      // Create an image for TextBoxBlock
      const image = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', image.id)

      // Create page with TextBoxBlock containing this image
      await testData.createPage(payload, {
        content: createLexicalWithTextBoxBlock(image.id),
      })

      await runCleanupJob(payload)

      // Verify image is preserved
      expect(await imageExists(payload, image.id)).toBe(true)
      expect(await imageInTrash(payload, image.id)).toBe(false)
    })

    it('preserves images referenced in pages LayoutBlock', async () => {
      // Create an image for LayoutBlock
      const image = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', image.id)

      // Create page with LayoutBlock containing this image
      await testData.createPage(payload, {
        content: createLexicalWithLayoutBlock([image.id]),
      })

      await runCleanupJob(payload)

      // Verify image is preserved
      expect(await imageExists(payload, image.id)).toBe(true)
      expect(await imageInTrash(payload, image.id)).toBe(false)
    })

    it('preserves images referenced in pages GalleryBlock', async () => {
      // Create images for GalleryBlock (minRows: 3)
      const image1 = await testData.createMediaImage(payload)
      const image2 = await testData.createMediaImage(payload)
      const image3 = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', image1.id)
      await backdateCreatedAt(payload, 'images', image2.id)
      await backdateCreatedAt(payload, 'images', image3.id)

      // Create page with GalleryBlock containing these images
      await testData.createPage(payload, {
        content: createLexicalWithGalleryBlock([image1.id, image2.id, image3.id]),
      })

      await runCleanupJob(payload)

      // Verify images are preserved
      expect(await imageExists(payload, image1.id)).toBe(true)
      expect(await imageExists(payload, image2.id)).toBe(true)
      expect(await imageExists(payload, image3.id)).toBe(true)
      expect(await imageInTrash(payload, image1.id)).toBe(false)
      expect(await imageInTrash(payload, image2.id)).toBe(false)
      expect(await imageInTrash(payload, image3.id)).toBe(false)
    })
  })

  // --- Grace period ---

  describe('Grace Period', () => {
    it('skips files created within grace period', async () => {
      // Create an orphan file (do NOT backdate - within grace period)
      const file = await testData.createFile(payload)

      // Verify file exists
      expect(await fileExists(payload, file.id)).toBe(true)

      await runCleanupJob(payload)

      // Verify file was NOT trashed (protected by grace period)
      expect(await fileExists(payload, file.id)).toBe(true)
      expect(await fileInTrash(payload, file.id)).toBe(false)
    })

    it('skips images created within grace period', async () => {
      // Create an orphan image (do NOT backdate - within grace period)
      const image = await testData.createMediaImage(payload)

      // Verify image exists
      expect(await imageExists(payload, image.id)).toBe(true)

      await runCleanupJob(payload)

      // Verify image was NOT trashed (protected by grace period)
      expect(await imageExists(payload, image.id)).toBe(true)
      expect(await imageInTrash(payload, image.id)).toBe(false)
    })
  })

  // --- Edge cases ---

  describe('Edge Cases', () => {
    it('handles empty database gracefully', async () => {
      // Just run the job - should complete without errors
      const result = await runCleanupJob(payload)

      // Should return valid result with zero or more counts
      expect(result).toHaveProperty('permanentlyDeletedFiles')
      expect(result).toHaveProperty('permanentlyDeletedImages')
      expect(result).toHaveProperty('trashedFiles')
      expect(result).toHaveProperty('trashedImages')
      expect(result).toHaveProperty('skippedImages')
      expect(result).toHaveProperty('errors')
      expect(result.errors).toBe(0)
    })

    it('handles all media referenced (nothing to clean)', async () => {
      // Create media that is all properly referenced
      const image1 = await testData.createMediaImage(payload)
      const image2 = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', image1.id)
      await backdateCreatedAt(payload, 'images', image2.id)

      // Reference both images (unique names to avoid slug collision)
      await testData.createAuthor(payload, { name: `Author ${uniqueId()}`, photo: image1.id })
      await testData.createLecture(payload, { thumbnail: image2.id })

      const result = await runCleanupJob(payload)

      // Both images should be preserved
      expect(await imageExists(payload, image1.id)).toBe(true)
      expect(await imageExists(payload, image2.id)).toBe(true)
      expect(result.errors).toBe(0)
    })

    it('returns correct counts for mixed operations', async () => {
      // Setup: Create various scenarios
      // 1. Trashed file (will be permanently deleted)
      // Note: payload.delete() hard-deletes. Use update() to set deletedAt for soft delete
      const trashedFile = await testData.createFile(payload)
      await trashLongAgo(payload, 'files', trashedFile.id)

      // 2. Trashed image (will be permanently deleted)
      const trashedImage = await testData.createMediaImage(payload)
      await trashLongAgo(payload, 'images', trashedImage.id)

      // 3. Orphan file (will be trashed)
      const orphanFile = await testData.createFile(payload)
      await backdateCreatedAt(payload, 'files', orphanFile.id)

      // 4. Orphan image (will be trashed - orientation tags are ignored)
      const orphanImage = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', orphanImage.id)

      // 5. Tagged image (will be skipped)
      // Image tags are now inline enum strings
      const skipTag = 'author' // Use a non-orientation tag
      const taggedImage = await testData.createMediaImage(payload, { tags: [skipTag] })
      await backdateCreatedAt(payload, 'images', taggedImage.id)

      const result = await runCleanupJob(payload)

      // Verify counts
      expect(result.permanentlyDeletedFiles).toBeGreaterThanOrEqual(1)
      expect(result.permanentlyDeletedImages).toBeGreaterThanOrEqual(1)
      expect(result.trashedFiles).toBeGreaterThanOrEqual(1)
      expect(result.trashedImages).toBeGreaterThanOrEqual(1)
      expect(result.skippedImages).toBeGreaterThanOrEqual(1)
      expect(result.errors).toBe(0)

      // Verify states
      expect(await fileInTrash(payload, orphanFile.id)).toBe(true)
      expect(await imageInTrash(payload, orphanImage.id)).toBe(true)
      expect(await imageExists(payload, taggedImage.id)).toBe(true)
      expect(await imageInTrash(payload, taggedImage.id)).toBe(false)
    })
  })

  // --- Default scan window ---

  describe('Default Scan Window', () => {
    /**
     * ⚠ Three cases, one per `month % 3` band, passed while eight months of uploads
     * in twelve were never scanned — one run cannot show that, so coverage across runs
     * is pinned in `tests/unit/job-schedules.spec.ts`. This pins one run's span.
     *
     * The six files are scanned and spared alternately, so no file id changes outcome.
     */
    it('scans uploads from 24 hours to 3 months old', async () => {
      const mockDate = new Date('2025-02-15T12:00:00Z')
      vi.setSystemTime(mockDate)

      const createAged = async (age: (date: Date) => void): Promise<number> => {
        const file = await testData.createFile(payload)
        const createdAt = new Date(mockDate)
        age(createdAt)
        await payload.update({
          collection: 'files',
          id: file.id,
          data: { createdAt: createdAt.toISOString() },
        })
        return file.id
      }

      const twoWeeksOld = await createAged((d) => d.setDate(d.getDate() - 14))
      const twelveHoursOld = await createAged((d) => d.setHours(d.getHours() - 12))
      const sixWeeksOld = await createAged((d) => d.setDate(d.getDate() - 45))
      const hundredDaysOld = await createAged((d) => d.setDate(d.getDate() - 100))
      const elevenWeeksOld = await createAged((d) => d.setDate(d.getDate() - 80))
      const sixMonthsOld = await createAged((d) => d.setMonth(d.getMonth() - 6))

      await runCleanupJobWithDefaultRange(payload)

      // Every age inside the span, where each band used to see only its own
      expect(await fileInTrash(payload, twoWeeksOld)).toBe(true)
      expect(await fileInTrash(payload, sixWeeksOld)).toBe(true)
      expect(await fileInTrash(payload, elevenWeeksOld)).toBe(true)
      // Inside the grace period, and past the span
      expect(await fileInTrash(payload, twelveHoursOld)).toBe(false)
      expect(await fileInTrash(payload, hundredDaysOld)).toBe(false)
      expect(await fileInTrash(payload, sixMonthsOld)).toBe(false)

      vi.useRealTimers()

      // ⚠ Remove them. Trashed at the mocked date, the three read as long-expired
      // trash to every later Phase A, and the 100-day file falls inside the next
      // case's window — each spends a later run's shared operation budget, and
      // the throughput case then has too few left to trash its own orphans.
      const fixtures = [
        twoWeeksOld,
        twelveHoursOld,
        sixWeeksOld,
        hundredDaysOld,
        elevenWeeksOld,
        sixMonthsOld,
      ]
      for (const id of fixtures) await payload.delete({ collection: 'files', id, trash: true })
    })

    /**
     * Phase A reads `deletedAt`, Phase B reads `createdAt`. Nothing outside the
     * scan window is safe from Phase A because of the window.
     */
    it('deletes trash whose createdAt is outside every Phase B range', async () => {
      // Mock date to January
      const mockDate = new Date('2025-01-15T12:00:00Z')
      vi.setSystemTime(mockDate)

      // Create trashed file from 6 months ago (outside any Phase B range)
      const trashedFile = await testData.createFile(payload)
      const sixMonthsAgo = new Date(mockDate)
      sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)
      const trashedLongAgo = new Date(mockDate)
      trashedLongAgo.setDate(trashedLongAgo.getDate() - 60)
      await payload.update({
        collection: 'files',
        id: trashedFile.id,
        data: {
          createdAt: sixMonthsAgo.toISOString(),
          deletedAt: trashedLongAgo.toISOString(),
        },
      })

      // Verify file is in trash
      expect(await fileInTrash(payload, trashedFile.id)).toBe(true)

      // Run cleanup job with default (month-based) date range
      const result = await runCleanupJobWithDefaultRange(payload)

      // Verify file was permanently deleted even though it is outside Phase B date range
      expect(result.permanentlyDeletedFiles).toBeGreaterThanOrEqual(1)

      // Verify file no longer exists (even in trash)
      const trashedFiles = await payload.find({
        collection: 'files',
        where: {
          and: [{ id: { equals: trashedFile.id } }, { deletedAt: { exists: true } }],
        },
        trash: true,
      })
      expect(trashedFiles.docs).toHaveLength(0)

      // Restore real time
      vi.useRealTimers()
    })
  })

  // --- THROUGHPUT FIX: Pagination to exceed 250 cap ---

  describe('Phase B: Throughput (exceeds old 250 cap)', () => {
    it('trashes all orphans in window exceeding 250 limit via pagination', async () => {
      // Create more orphans than the injected cap (6).
      // This verifies option (b): loop/paginate until maxOperations is reached.
      // With maxOperations=6, we can process at most 6 operations total (files + images combined).
      // Create 5 orphan files to test that we process beyond a single fetch batch.
      const orphanCount = 5
      const orphanIds: number[] = []

      // Create orphan files outside any references
      for (let i = 0; i < orphanCount; i++) {
        const file = await testData.createFile(payload)
        // Backdate so it is in the cleanup window
        await backdateCreatedAt(payload, 'files', file.id, 48)
        orphanIds.push(file.id)
      }

      // Run cleanup job (with a test date range that includes all orphans)
      const result = await runCleanupJob(payload)

      // With 5 orphan files and a per-run file cap of Math.floor(6/2)=3, the loop
      // must trash MULTIPLE files (not just the first fetched) — that's the
      // pagination-throughput behavior this test exists to prove. A single-item
      // regression would trash only 1.
      expect(result.trashedFiles).toBeGreaterThanOrEqual(2)

      // The trashed items are the orphans we created, not some other side effect.
      let trashedCount = 0
      for (const id of orphanIds) {
        if (await fileInTrash(payload, id)) {
          trashedCount++
        }
      }
      expect(trashedCount).toBeGreaterThanOrEqual(2)
    })

    it('trashes both files and images using pagination', async () => {
      // Verify pagination works for images as well.
      // With maxOperations=6, we can process at most 3 items (files or images).
      // Create 4 images to exceed the cap and test pagination across image types.
      const imageCount = 4
      const imageIds: number[] = []

      for (let i = 0; i < imageCount; i++) {
        const image = await testData.createImage(payload)
        await backdateCreatedAt(payload, 'images', image.id, 48)
        imageIds.push(image.id)
      }

      const result = await runCleanupJob(payload)

      // The image loop must also trash MULTIPLE images (throughput beyond a single
      // fetched item), proving pagination applies to the image phase too.
      expect(result.trashedImages).toBeGreaterThanOrEqual(2)

      // The trashed images are the orphans we created.
      let trashedImages = 0
      for (const id of imageIds) {
        if (await imageInTrash(payload, id)) {
          trashedImages++
        }
      }
      expect(trashedImages).toBeGreaterThanOrEqual(2)
    })
  })
  /**
   * Each fixture here creates a `files` row, and an image id read as a referenced file
   * id once let the ids a case landed on decide whether the suite passed. The scan
   * matches the collection a node names (#1118), so these cases need not go last.
   */
  describe('Phase A: Trash Retention', () => {
    /**
     * ⚠ The defect that kept this job off every automatic queue (#878). Phase A
     * queried `deletedAt: { exists: true }` with no age bound, so a run deleted
     * an item an editor had hand-trashed minutes earlier, irrecoverably.
     */
    it('spares trash newer than the retention cutoff', async () => {
      const file = await testData.createFile(payload)
      await payload.update({
        collection: 'files',
        id: file.id,
        data: { deletedAt: new Date().toISOString() },
      })

      await runCleanupJob(payload)

      expect(await fileInTrash(payload, file.id)).toBe(true)
    })

    it('counts without deleting under dryRun', async () => {
      const file = await testData.createFile(payload)
      await trashLongAgo(payload, 'files', file.id)

      const result = await runCleanupJob(payload, { dryRun: true })

      expect(result.dryRun).toBe(true)
      expect(result.permanentlyDeletedFiles).toBeGreaterThanOrEqual(1)
      expect(await fileInTrash(payload, file.id)).toBe(true)
    })
  })
  describe('Localized references', () => {
    // Last in the file on purpose: the throughput cases above assert against
    // the orphan backlog every earlier case leaves behind, and one more run of
    // the job spends the budget they measure.
    it('preserves a file referenced only by a non-English panel', async () => {
      // `panels` is localized (#977), so a scan of the default locale alone
      // never sees this reference and the file reads as an orphan.
      const videoFile = await testData.createFile(payload, {}, 'video-30s.mp4')
      await backdateCreatedAt(payload, 'files', videoFile.id)

      const lesson = await testData.createLesson(payload, { panels: [{ title: 'English' }] })
      await payload.update({
        collection: 'lessons',
        id: lesson.id,
        locale: 'fr',
        data: { panels: [{ media: videoFile.id }] },
      })

      await runCleanupJob(payload)

      expect(await fileExists(payload, videoFile.id)).toBe(true)
      expect(await fileInTrash(payload, videoFile.id)).toBe(false)
    })

    // `introAudio` became localized in #1016, and the job needed no change for
    // it: `schemaUtils` reads each field's own `localized` flag while walking
    // the schema, and the scan reads `locale: 'all'`. This asserts that rather
    // than restating it — a recording attached in Czech alone is in use.
    it('preserves a recording referenced only by a non-English intro audio', async () => {
      const recording = await testData.createFile(payload, {}, 'audio-42s.mp3')
      await backdateCreatedAt(payload, 'files', recording.id)

      const lesson = await testData.createLesson(payload)
      await payload.update({
        collection: 'lessons',
        id: lesson.id,
        locale: 'cs',
        data: { introAudio: recording.id },
      })

      await runCleanupJob(payload)

      expect(await fileExists(payload, recording.id)).toBe(true)
      expect(await fileInTrash(payload, recording.id)).toBe(false)
    })

    // ⚠ **A cascade child is not a user of its parent.** `transcripts.source` points at
    // the `files` row the cue set belongs to, and `Files.ts` deletes that row with the
    // file, so the pointer cannot keep the file in use. The walk read it as one and no
    // transcribed recording was trashed again (#1016); the upload below makes such a row.
    const transcriptCount = async (fileId: number): Promise<number> =>
      (
        await payload.count({
          collection: 'transcripts',
          where: { source: { equals: { relationTo: 'files', value: fileId } } },
          overrideAccess: true,
        })
      ).totalDocs

    it('trashes a recording whose only reference is its own cue row', async () => {
      const recording = await testData.createFile(payload, {}, 'audio-42s.mp3')
      await backdateCreatedAt(payload, 'files', recording.id)
      expect(await transcriptCount(recording.id)).toBe(1)

      await runCleanupJob(payload)

      expect(await fileInTrash(payload, recording.id)).toBe(true)
    })

    // The other half, and the one that makes the fix safe: the skip is the
    // exact cascade field, so a lesson's own reference still protects the file
    // even while a cue row names it too.
    it('still preserves a recording a lesson references, cue row or not', async () => {
      const recording = await testData.createFile(payload, {}, 'audio-42s.mp3')
      await backdateCreatedAt(payload, 'files', recording.id)
      const lesson = await testData.createLesson(payload)
      await payload.update({
        collection: 'lessons',
        id: lesson.id,
        locale: 'cs',
        data: { introAudio: recording.id },
      })
      expect(await transcriptCount(recording.id)).toBe(1)

      await runCleanupJob(payload)

      expect(await fileExists(payload, recording.id)).toBe(true)
      expect(await fileInTrash(payload, recording.id)).toBe(false)
    })

    it('preserves an image referenced only by an unpublished draft', async () => {
      // A draft save writes the versions table alone, so the main row never sees it.
      const image = await testData.createMediaImage(payload)
      await backdateCreatedAt(payload, 'images', image.id)
      const page = await testData.createPage(payload)
      await payload.update({
        collection: 'pages',
        id: page.id,
        draft: true,
        data: { content: createLexicalWithTextBoxBlock(image.id) },
      })

      await runCleanupJob(payload)

      expect(await imageExists(payload, image.id)).toBe(true)
    })
  })

  describe('Phase A: Referenced trash', () => {
    // Last in the file: these runs raise `maxOperations` so the whole expired backlog
    // fits one Phase A page, which would otherwise decide whether a fixture is looked
    // at — and that spends the budget the throughput cases measure.
    const RUN = { maxOperations: 50 }

    it('spares a trashed image a published page still references', async () => {
      const image = await testData.createMediaImage(payload)
      await testData.createPage(payload, { content: createLexicalWithTextBoxBlock(image.id) })
      await trashLongAgo(payload, 'images', image.id)

      const result = await runCleanupJob(payload, RUN)

      expect(result.skippedReferenced).toBeGreaterThanOrEqual(1)
      expect(await imageInTrash(payload, image.id)).toBe(true)
    })

    it('spares a trashed file referenced only by a non-English panel', async () => {
      const videoFile = await testData.createFile(payload, {}, 'video-30s.mp4')
      const lesson = await testData.createLesson(payload, { panels: [{ title: 'English' }] })
      await payload.update({
        collection: 'lessons',
        id: lesson.id,
        locale: 'fr',
        data: { panels: [{ media: videoFile.id }] },
      })
      await trashLongAgo(payload, 'files', videoFile.id)

      const result = await runCleanupJob(payload, RUN)

      expect(result.skippedReferenced).toBeGreaterThanOrEqual(1)
      expect(await fileInTrash(payload, videoFile.id)).toBe(true)
    })

    it('spares a trashed image referenced only under a named tab', async () => {
      const image = await testData.createMediaImage(payload)
      await testData.createAppCard(payload, { default: { image: image.id } })
      await trashLongAgo(payload, 'images', image.id)

      const result = await runCleanupJob(payload, RUN)

      expect(result.skippedReferenced).toBeGreaterThanOrEqual(1)
      expect(await imageInTrash(payload, image.id)).toBe(true)
    })

    it('still deletes expired trash nothing references', async () => {
      const file = await testData.createFile(payload)
      await trashLongAgo(payload, 'files', file.id)

      const result = await runCleanupJob(payload, RUN)

      expect(result.permanentlyDeletedFiles).toBeGreaterThanOrEqual(1)
      expect(await fileInTrash(payload, file.id)).toBe(false)
    })

    it('reports the same skipped count under dryRun as a live run', async () => {
      const image = await testData.createMediaImage(payload)
      await testData.createPage(payload, { content: createLexicalWithTextBoxBlock(image.id) })
      await trashLongAgo(payload, 'images', image.id)

      const dry = await runCleanupJob(payload, { ...RUN, dryRun: true })
      const live = await runCleanupJob(payload, RUN)

      expect(dry.skippedReferenced).toBeGreaterThanOrEqual(1)
      expect(dry.skippedReferenced).toBe(live.skippedReferenced)
      expect(await imageInTrash(payload, image.id)).toBe(true)
    })

    it('scans references once a run, not once a phase', async () => {
      // The scan walks every collection twice over, so a second one is the
      // most expensive thing this job can do by accident.
      const info = vi.spyOn(payload.logger, 'info')
      try {
        await runCleanupJob(payload, RUN)
        const scans = info.mock.calls.filter(
          ([entry]) => (entry as { msg?: string } | undefined)?.msg === 'Reference scan completed',
        )
        expect(scans).toHaveLength(1)
      } finally {
        info.mockRestore()
      }
    })
  })
})
