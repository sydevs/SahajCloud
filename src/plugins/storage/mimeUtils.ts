/**
 * MIME Type Utilities
 *
 * Shared utilities for MIME type classification used by both storage adapters
 * and URL field factories to ensure consistent routing logic.
 */

/** Media category classification */
export type MimeCategory = 'image' | 'video' | 'other'

/**
 * Determine the media category for a given MIME type
 *
 * The routing the storage adapters and the URL field factories share: `image`
 * → Cloudflare Images, `video` → Cloudflare Stream, `other` → R2 (PDFs, audio).
 */
export function getMimeCategory(mimeType: string | undefined): MimeCategory {
  if (!mimeType) return 'other'
  if (mimeType.startsWith('image/')) return 'image'
  if (mimeType.startsWith('video/')) return 'video'
  return 'other'
}
